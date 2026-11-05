import { createRoot } from 'react-dom/client';
import { App } from '../../ui/App';
import { extensionPlatform } from './platform';

createRoot(document.getElementById('root')!).render(<App platform={extensionPlatform} />);
