import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../engine/index.js';
import { App } from './App.js';
import './styles.css';

document.title = `AC Toolbox Redux v${__APP_VERSION__}`;
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
