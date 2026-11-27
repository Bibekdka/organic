import { StrictMode, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider as NextThemesProvider, type ThemeProviderProps } from 'next-themes';
import App from './App.tsx';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import './index.css';

const ThemeProvider = NextThemesProvider as ComponentType<
  ThemeProviderProps & { children?: ReactNode }
>;

createRoot(window.document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey="organic_o_eats_theme"
      disableTransitionOnChange
    >
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </ThemeProvider>
  </StrictMode>,
);
