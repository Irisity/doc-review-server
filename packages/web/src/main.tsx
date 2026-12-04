import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import '@fontsource-variable/manrope/index.css';
import '@fontsource-variable/source-serif-4/index.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// The colon keeps the app's ids apart from heading ids, which never hold one.
const ROOT_ID = 'doc-review:root';
const root = document.getElementById(ROOT_ID);
if (!root) throw new Error(`The page has no element with the id ${ROOT_ID}.`);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
