import React from 'react';
import { createRoot } from 'react-dom/client';
import { MainApp } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MainApp />
  </React.StrictMode>,
);
