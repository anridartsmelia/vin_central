import React from 'react';
import { createRoot } from 'react-dom/client';
import { migrateStorage } from './kit/storage';
// The VIN Central "Deep Field" type (decision D21), self-hosted through @fontsource (no CDN):
// Barlow Condensed (display), IBM Plex Sans (UI), IBM Plex Mono (data). Latin subsets only
// for those three; Georgian comes from Noto Sans Georgian, which sits in every stack
// (kit/tokens.css), because Plex and Barlow have no Georgian glyphs.
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '@fontsource/noto-sans-georgian/georgian-400.css';
import '@fontsource/noto-sans-georgian/georgian-500.css';
import '@fontsource/noto-sans-georgian/georgian-600.css';
import '@fontsource/noto-sans-georgian/georgian-700.css';
import './styles.css';
import App from './App';

// First, before any provider reads a preference: move the keys of the two apps this one
// replaces (demandlab.*, vc.*) onto the one `vp.*` set, and delete the old JWT.
migrateStorage();

// The providers (language, session, explanations, the shared car, tours) are mounted in
// App.tsx, so the whole wiring is in one place (spec 11.3 WP2.4).
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
