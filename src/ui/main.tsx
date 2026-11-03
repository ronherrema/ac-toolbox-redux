import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../engine/index.js';
import { App } from './App.js';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
