import './base.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { cache } from './data.ts';
import { CodeWorkers } from './review/code.tsx';

createRoot(document.getElementById('root')!).render(<QueryClientProvider client={cache}><CodeWorkers><App /></CodeWorkers></QueryClientProvider>);
