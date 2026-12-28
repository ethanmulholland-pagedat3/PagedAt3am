import { initializeApp } from "https://gstatic.com";
import { getAnalytics, logEvent } from "https://gstatic.com";

const firebaseConfig = {
  apiKey: "AIzaSyCgxe0T_-gfislPSqnWgjAtEi11n4nNwHs",
  authDomain: "pagedat3am.firebaseapp.com",
  projectId: "pagedat3am",
  storageBucket: "pagedat3am.firebasestorage.app",
  messagingSenderId: "1098089102913",
  appId: "1:1098089102913:web:b8f96d012b746cef8d90c0",
  measurementId: "G-NDQ31TT4HG"
};

const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

export function trackScreen(screenName, screenClass) {
  logEvent(analytics, "screen_view", {
    firebase_screen: screenName,
    firebase_screen_class: screenClass
  });
}

// Track initial load
trackScreen("home_post_list", "ListView");

