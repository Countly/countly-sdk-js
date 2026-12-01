import React from 'react';
import { createRoot } from 'react-dom/client';
import { CountlyProvider } from './CountlyProvider.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import App from './App.jsx';
import { logLine } from './log.js';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <CountlyProvider
      config={{
        // NOTE: replace appKey and url with your own Countly server credentials.
        appKey: 'YOUR_APP_KEY',
        url: 'https://api.count.ly',
        enableConsoleLogging: true,
        logLevel: 'info',
        logger: (level, message, data) => logLine(level, data === undefined ? message : `${message} ${JSON.stringify(data)}`),
      }}
    >
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </CountlyProvider>
  </React.StrictMode>
);
