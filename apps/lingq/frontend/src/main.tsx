import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './styles/workspace.css';
import './styles/learning-material.css';
// Initialize dark mode DOM attribute before first paint
import './utils/dark-mode';
import { clientLog } from './utils/client-log';
import { getAuthState } from './auth/auth-api';

// The document preloads this credentialed GET. Fast sessions can render the
// authenticated route in the first commit; slow sessions still show its status.
const authRequest = getAuthState();
const root = ReactDOM.createRoot(document.getElementById('root')!);
let mounted = false;
function mount(initialAuth?: Awaited<typeof authRequest>) {
  if (mounted) return;
  mounted = true;
  root.render(<React.StrictMode><App initialAuth={initialAuth} authRequest={authRequest} /></React.StrictMode>);
}
const pending = window.setTimeout(() => mount(), 80);
authRequest.then(state => mount(state), () => mount()).finally(() => window.clearTimeout(pending));
clientLog.info('SERVICE_STARTED', { component: 'react', operation: 'bootstrap' });
