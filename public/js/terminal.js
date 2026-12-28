import { posts } from './posts.js';
import { trackScreen } from './analytics.js';

const postContainer = document.getElementById('post-container');
const listView = document.getElementById('list-view');
const articleView = document.getElementById('article-view');
const articleTarget = document.getElementById('article-target');
const currentCmd = document.getElementById('current-cmd');
const cliInput = document.getElementById('cli-input');
const helpOutput = document.getElementById('help-output');

function toggleHelp(show) {
  helpOutput.classList.toggle('visible', show);
}

function renderPosts(filter = 'all') {
  postContainer.innerHTML = '';
  const filtered = filter === 'all' ? posts : posts.filter(p => p.tag === filter);

  filtered.forEach(post => {
    const card = document.createElement('div');
    card.className = 'post-card';
    card.addEventListener('click', () => openPost(post.id));
    card.innerHTML = `
      <div class="post-meta">
        <span>${post.date}</span>
        <span>${post.readTime}</span>
        <span class="tag">#${post.tag}</span>
      </div>
      <h2>./${post.id}.md</h2>
      <p><strong>${post.title}</strong> — ${post.summary}</p>
    `;
    postContainer.appendChild(card);
  });
}

function filterPosts(tag, btnElement) {
  toggleHelp(false);
  showList();
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  if (btnElement) btnElement.classList.add('active');

  currentCmd.textContent = tag === 'all'
    ? 'ls -lt ./posts'
    : `grep -rnw './posts' -e '#${tag}'`;
  renderPosts(tag);
}

function openPost(id) {
  const post = posts.find(p => p.id === id);
  if (!post) return;
  toggleHelp(false);
  articleTarget.innerHTML = post.content;
  listView.style.display = 'none';
  articleView.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  trackScreen(`post_${id}`, 'ArticleView');
}

function showList() {
  articleView.classList.remove('active');
  listView.style.display = 'block';
  trackScreen('home_post_list', 'ListView');
}

function runCmd(raw) {
  const val = raw.trim().toLowerCase();
  if (val === 'help' || val === '--help' || val === '?') {
    showList();
    currentCmd.textContent = 'sre-blog --help';
    toggleHelp(true);
  } else if (val === 'ls' || val === 'clear') {
    filterPosts('all', document.querySelector('.nav-btn'));
  } else if (val === 'kubernetes') {
    filterPosts('kubernetes', document.querySelectorAll('.nav-btn')[1]);
  } else if (val === 'open' || val.startsWith('cat')) {
    openPost('debugging-k8s-oomkilled-crashloop');
  } else if (val === 'kubectl get pods') {
    showList();
    toggleHelp(false);
    currentCmd.textContent = 'payment-worker-7d9f8b6c4-x92k1   1/1   Running   0   42d';
  } else if (val) {
    showList();
    toggleHelp(false);
    currentCmd.textContent = `bash: ${val}: command not found (type 'help')`;
  }
}

// Event Listeners
document.querySelectorAll('.nav-btn[data-filter]').forEach(btn => {
  btn.addEventListener('click', () => filterPosts(btn.dataset.filter, btn));
});

document.querySelectorAll('[data-cmd]').forEach(el => {
  el.addEventListener('click', () => runCmd(el.dataset.cmd));
});

document.getElementById('help-close').addEventListener('click', () => toggleHelp(false));
document.getElementById('back-btn').addEventListener('click', showList);

cliInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    runCmd(cliInput.value);
    cliInput.value = '';
  } else if (e.key === 'Escape') {
    toggleHelp(false);
  }
});

// Initial render
renderPosts();

