import React from 'react';
import ReactDOM from 'react-dom/client';
import { installTauriBridge } from './bridge/tauriBridge';
import App from './App';
import './styles.css';

installTauriBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
