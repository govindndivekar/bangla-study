import { createRoot } from 'react-dom/client';
import { App } from '../../ui/App';
import { createWebPlatform } from './platform';

if ('serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js');

createRoot(document.getElementById('root')!).render(<App platform={createWebPlatform()} />);
