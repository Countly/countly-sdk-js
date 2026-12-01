<script setup>
import { ref, nextTick, onBeforeUnmount } from 'vue';
import { useCountly } from './useCountly.js';

const logEntries = ref([]);
const logBody = ref(null);

function logLine(level, message) {
  logEntries.value.push({ level, message: String(message), ts: new Date().toLocaleTimeString() });
  if (logEntries.value.length > 200) logEntries.value.shift();
  nextTick(() => {
    if (logBody.value) logBody.value.scrollTop = logBody.value.scrollHeight;
  });
}

const client = useCountly({
  // NOTE: replace appKey and url with your own Countly server credentials.
  appKey: 'YOUR_APP_KEY',
  url: 'https://api.count.ly',
  enableConsoleLogging: true,
  logLevel: 'info',
  logger: (level, message, data) => logLine(level, data === undefined ? message : `${message} ${JSON.stringify(data)}`),
});

const count = ref(0);
const userId = ref('');
const route = ref('/home');

function increment() {
  count.value += 1;
  client.events.track({
    key: 'counter_incremented',
    count: 1,
    segmentation: { value: count.value },
  });
  logLine('ok', `events.track('counter_incremented') → ${count.value}`);
}

function trackView() {
  client.views.track(route.value);
  logLine('ok', `views.track('${route.value}')`);
}

function identify() {
  if (!userId.value.trim()) return;
  client.changeDeviceID(userId.value.trim(), { merge: true });
  client.users.set({ username: userId.value.trim() });
  logLine('ok', `identified as ${userId.value.trim()}`);
}

function reportError() {
  try {
    throw new Error('Demo handled error from Vue app');
  } catch (err) {
    client.crashes.report(err, { area: 'demo-button' }, { nonfatal: true });
    logLine('ok', 'crashes.report (nonfatal)');
  }
}

function flush() {
  client.flush()
    .then(() => logLine('ok', 'flushed'))
    .catch((e) => logLine('error', `flush failed: ${e.message}`));
}

onBeforeUnmount(() => {
  client.flush().catch(() => {});
});
</script>

<template>
  <div class="container">
    <header class="masthead">
      <h1>Countly SDK — Vue</h1>
      <p>
        Composition API + a <code>useCountly</code> composable returning a
        module-scoped singleton client. Replace <code>YOUR_APP_KEY</code> in
        <code>src/App.vue</code> to send to a real server; until then sends
        fail and appear in the log below.
      </p>
    </header>

    <section class="card">
      <h3>Counter event</h3>
      <button @click="increment">increment ({{ count }})</button>
    </section>

    <section class="card">
      <h3>View tracking</h3>
      <input v-model="route" placeholder="/path" />
      <button @click="trackView">views.track</button>
    </section>

    <section class="card">
      <h3>Identify user</h3>
      <input v-model="userId" placeholder="user id" />
      <button @click="identify">changeDeviceID + users.set</button>
    </section>

    <section class="card">
      <h3>Crash</h3>
      <button @click="reportError">report handled error</button>
    </section>

    <section class="card">
      <h3>Lifecycle</h3>
      <button @click="flush">flush</button>
    </section>

    <footer class="log-panel">
      <div class="log-head">Live log</div>
      <div class="log-body" ref="logBody">
        <div v-for="(e, i) in logEntries" :key="i" :class="`log-line log-${e.level}`">{{ e.ts }}  {{ e.message }}</div>
      </div>
    </footer>
  </div>
</template>
