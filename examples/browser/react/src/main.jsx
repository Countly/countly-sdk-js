import React from 'react';
import { createRoot } from 'react-dom/client';
import { CountlyProvider, createCountly } from './CountlyProvider.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import App from './App.jsx';
import { logLine } from './log.js';
import './styles.css';

const countly = createCountly({
  // NOTE: replace appKey and url with your own Countly server credentials.
  appKey: 'YOUR_APP_KEY',
  url: 'https://api.count.ly',
  enableConsoleLogging: true,
  logLevel: 'info',
  logger: (message, level, data) => logLine(level, data === undefined ? message : `${message} ${JSON.stringify(data)}`),
});

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <CountlyProvider client={countly}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </CountlyProvider>
  </React.StrictMode>
);
