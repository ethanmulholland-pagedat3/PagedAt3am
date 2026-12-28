export const posts = [
  {
    id: "debugging-k8s-oomkilled-crashloop",
    date: "2026-12-28",
    readTime: "12 min read",
    tag: "kubernetes",
    title: "Debugging OOMKilled & CrashLoopBackOff in Production Kubernetes",
    summary: "A complete incident runbook: tracing a 02:14 UTC payment-worker outage, separating cgroup OOM kills from node-level eviction, inspecting dead containers, and tuning JVM/Go/Node memory boundaries.",
    content: `
      <main class="terminal-body">
      
      <!-- LIST VIEW -->
      <div id="list-view" style="display: none;">
        <div class="cmd-line">
          <span class="prompt-user">sre@blog</span>:<span class="path">~/blog</span>$ <span class="cmd" id="current-cmd">ls -lt ./posts</span><span class="cursor"></span>
        </div>

        <!-- Inline Terminal Help Box -->
        <div id="help-output" class="help-box" role="region" aria-label="Available terminal commands">
          <div class="help-header">
            <span>GNU bash, version 5.2 — SRE Blog Shell (click a command or type below)</span>
            <span class="help-close" onclick="toggleHelp(false)">[close / Esc]</span>
          </div>
          <div class="help-row">
            <span class="help-cmd" onclick="runCmd('ls')">ls</span>
            <span>List all published engineering posts</span>
          </div>
          <div class="help-row">
            <span class="help-cmd" onclick="runCmd('open')">open</span>
            <span>Read the Kubernetes OOMKilled &amp; CrashLoop post</span>
          </div>
          <div class="help-row">
            <span class="help-cmd" onclick="runCmd('kubectl get pods')">kubectl get pods</span>
            <span>Inspect live production pod status</span>
          </div>
          <div class="help-row">
            <span class="help-cmd" onclick="runCmd('clear')">clear</span>
            <span>Dismiss help output and reset terminal view</span>
          </div>
        </div>

        <div class="post-list" id="post-container"><div class="post-card">
          <div class="post-meta">
            <span>2026-12-28</span>
            <span>12 min read</span>
            <span class="tag">#kubernetes</span>
          </div>
          <h2>./debugging-k8s-oomkilled-crashloop.md</h2>
          <p><strong>Debugging OOMKilled &amp; CrashLoopBackOff in Production Kubernetes</strong> — A complete incident runbook: tracing a 02:14 UTC payment-worker outage, separating cgroup OOM kills from node-level eviction, inspecting dead containers, and tuning JVM/Go/Node memory boundaries.</p>
        </div></div>
      </div>

      <!-- ARTICLE READER VIEW -->
      <article id="article-view" class="article-view active">
        <button class="back-btn" onclick="showList()">← cd .. (Back to all posts)</button>
        <div class="article-content" id="article-target">
          <div class="post-meta">
            <span>DATE: 2026-12-28</span>
            <span>READ TIME: 12 MIN</span>
            <span class="tag">#kubernetes</span>
          </div>
          <h1>Debugging OOMKilled &amp; CrashLoopBackOff in Production Kubernetes</h1>
          <div class="article-body">
            <p>Few pager alerts are as disorienting as a critical service entering <code>CrashLoopBackOff</code> with completely empty application logs. When a container vanishes mid-request without flushing stdout or printing a stack trace, your application didn't throw an unhandled exception—the Linux kernel executed it first.</p>

            <div class="scenario-box">
              <div class="scenario-header">
                <span>Production Incident Scenario // INC-4092</span>
                <span>Severity: SEV-2 | Service: payment-worker</span>
              </div>
              <p style="margin-bottom:0.5rem;"><strong>02:14 UTC:</strong> PagerDuty fires for elevated 503 errors on the checkout settlement pipeline. Within three minutes, 6 of 8 <code>payment-worker</code> pods enter <code>CrashLoopBackOff</code> with restart backoffs climbing toward 5 minutes.</p>
              <p style="margin-bottom:0;"><strong>Initial Symptom:</strong> Standard <code>kubectl logs</code> returns zero lines, CPU utilization sits at a calm 22%, and no recent code deploy occurred in the last 18 hours. However, upstream webhook batch sizes quietly doubled due to an end-of-month merchant payout run.</p>
            </div>

            <h3>1. Why CrashLoopBackOff Happens (and What Exit Code 137 Means)</h3>
            <p><code>CrashLoopBackOff</code> is not an error itself—it is Kubernetes' backoff timer telling you that a container keeps starting, crashing, and restarting (with delays doubling from 10s → 20s → 40s up to a 5-minute cap).</p>
            <p>To find out <em>why</em> the container died, look at its exit code:</p>

            <table class="checklist-table">
              <thead>
                <tr>
                  <th>Exit Code</th>
                  <th>Signal / Meaning</th>
                  <th>Most Common Kubernetes Cause</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>Exit Code 137</code></td>
                  <td><code>SIGKILL</code> (128 + 9)</td>
                  <td>Container hit its cgroup memory limit (<code>OOMKilled</code>) or failed a liveness probe timeout.</td>
                </tr>
                <tr>
                  <td><code>Exit Code 143</code></td>
                  <td><code>SIGTERM</code> (128 + 15)</td>
                  <td>Graceful termination during rollout, node drain, or HPA scale-down.</td>
                </tr>
                <tr>
                  <td><code>Exit Code 1</code></td>
                  <td>Application Error</td>
                  <td>Unhandled exception, missing config secret, or failed DB connection on startup.</td>
                </tr>
                <tr>
                  <td><code>Exit Code 126/127</code></td>
                  <td>Command / Permission</td>
                  <td>Bad <code>entrypoint</code> path, missing binary in distroless image, or non-executable script.</td>
                </tr>
              </tbody>
            </table>

            <div class="callout">
              <strong>Container OOM vs. Node OOM:</strong> A container can be OOM-killed even when the node has gigabytes of free RAM—because Linux enforces the pod's <code>resources.limits.memory</code> via cgroups. Conversely, if a pod has no memory limit set, a memory leak can exhaust the entire node's RAM and trigger the kernel OOM killer against critical system daemons like <code>kubelet</code>.
            </div>

            <h3>2. Step-by-Step Triage During an Active Outage</h3>

            <h4>Step A: Inspect Last State and Termination Reason</h4>
            <p>Don't look at the pod's current restarting container; inspect <code>Last State</code> using <code>kubectl describe</code>:</p>
            <pre><code>$ kubectl describe pod payment-worker-7d9f8b6c4-x92k1 -n prod

Containers:
  payment-worker:
    State:          Waiting
      Reason:       CrashLoopBackOff
    Last State:     Terminated
      Reason:       OOMKilled
      Exit Code:    137
      Started:      Mon, 28 Dec 2026 02:14:03 +0000
      Finished:     Mon, 28 Dec 2026 02:14:19 +0000
    Limits:
      memory:       512Mi
    Requests:
      memory:       256Mi</code></pre>
            <p>Notice the 16-second lifespan between <code>Started</code> and <code>Finished</code>, paired with <code>Reason: OOMKilled</code>. That confirms the kernel terminated the process immediately upon crossing <code>512Mi</code> of Resident Set Size (RSS).</p>

            <h4>Step B: Pull Logs From the Terminated Instance</h4>
            <p>Running <code>kubectl logs</code> without flags queries the newly restarted container, which hasn't processed traffic yet. Pass <code>--previous</code> (<code>-p</code>) to inspect the logs right before the kill:</p>
            <pre><code>$ kubectl logs payment-worker-7d9f8b6c4-x92k1 -n prod --previous --tail=50

2026-12-28T02:14:17.812Z INFO  [batch-consumer] Processing settlement payload: 48,200 records (142MB JSON)
2026-12-28T02:14:18.904Z INFO  [batch-consumer] Unmarshaling payload into memory slice...</code></pre>
            <p>The log cuts off mid-operation—proving the worker tried to unmarshal a 142MB JSON payload into memory all at once, ballooning heap + buffer allocations past 512Mi.</p>

            <h4>Step C: Check Node-Level Kernel Logs (When Pod Events Are Unclear)</h4>
            <p>Sometimes <code>kubectl describe</code> shows <code>Error</code> instead of <code>OOMKilled</code> (for instance, when a sidecar or sub-process inside the container gets killed without killing PID 1). Check the node's kernel ring buffer via <code>dmesg</code> or <code>journalctl</code>:</p>
            <pre><code>$ kubectl debug node/ip-10-0-42-19.ec2.internal -it --image=ubuntu -- chroot /host dmesg -T | grep -i -E "killed process|oom"

[Mon Dec 28 02:14:19 2026] Memory cgroup out of memory: Killed process 88412 (payment-worker) total-vm:1482912kB, anon-rss:521400kB, file-rss:2888kB</code></pre>
            <p>Here <code>anon-rss: 521400kB</code> (~509MiB) confirms the exact process name and memory footprint at the moment of death.</p>

            <h3>3. Live Heap Inspection with Ephemeral Containers</h3>
            <p>Minimal production images (like Distroless or Alpine) deliberately exclude shells, <code>curl</code>, and profilers. Instead of pushing an emergency debug image to production, attach an ephemeral container directly into the live pod's process namespace:</p>
            <pre><code>$ kubectl debug -it payment-worker-7d9f8b6c4-x92k1 -n prod \
  --image=nicolaka/netshoot \
  --target=payment-worker</code></pre>
            <p>Because <code>--target=payment-worker</code> shares the PID namespace, you can inspect live memory maps or capture a pprof/heap profile while traffic is flowing:</p>
            <pre><code># Inside the ephemeral debug container:
$ ps aux
PID   USER     TIME  COMMAND
    1 65532     0:12 /app/payment-worker

# Inspect real-time RSS and swap/page breakdown
$ grep -E "VmRSS|VmHWM|RssAnon" /proc/1/status
VmHWM:    489120 kB
VmRSS:    471040 kB
RssAnon:  468200 kB</code></pre>

            <div class="callout info">
              <strong>Pro Tip for CrashLooping Pods:</strong> If a pod crashes in under 2 seconds before you can attach <code>kubectl debug</code>, create a temporary debug copy of the pod with its entrypoint overridden to <code>sleep infinity</code> using:<br>
              <code>kubectl debug payment-worker-7d9f8b6c4-x92k1 -it --copy-to=payment-debug --container=payment-worker -- sh</code>
            </div>

            <h3>4. Fixing the Root Cause: Runtime Memory Boundaries</h3>
            <p>Raising <code>resources.limits.memory</code> from <code>512Mi</code> to <code>1Gi</code> stops the bleeding during the outage, but permanent reliability requires making your runtime aware of its container ceiling—and streaming large payloads instead of buffering them in RAM:</p>
            <ul>
              <li><strong>Go Services:</strong> Go's garbage collector doesn't automatically read cgroup limits unless configured. Set <code>GOMEMLIMIT=435MiB</code> (~85% of a 512Mi pod limit) so the runtime triggers GC cycles aggressively before the kernel OOM killer intervenes.</li>
              <li><strong>JVM / Java:</strong> Never hardcode <code>-Xmx</code> without leaving room for native off-heap memory (thread stacks, Metaspace, Netty direct buffers). Use <code>-XX:MaxRAMPercentage=75.0</code> so at least 25% of the container limit remains available for non-heap overhead.</li>
              <li><strong>Node.js:</strong> V8 defaults to a ~1.5GB–4GB heap cap regardless of small container limits. Explicitly pass <code>NODE_OPTIONS="--max-old-space-size=384"</code> inside a 512Mi container.</li>
              <li><strong>Architecture Fix (INC-4092):</strong> We replaced full-payload <code>json.Unmarshal</code> with a streaming JSON decoder (<code>json.NewDecoder</code>) and bounded worker concurrency to 4 in-flight batches—dropping peak pod RSS from 512Mi down to a flat <strong>94Mi</strong>.</li>
            </ul>
          </div>
        </div>
      </article>

    </main>
    `
  }
];

