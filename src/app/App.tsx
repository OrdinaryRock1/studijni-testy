import { useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { CatalogProvider } from './CatalogProvider';
import { createAppRouter } from './router';
import { ThemeProvider } from './ThemeProvider';

export function App() {
  const [router] = useState(createAppRouter);
  return (
    <ThemeProvider>
      <CatalogProvider>
        <RouterProvider router={router} />
      </CatalogProvider>
    </ThemeProvider>
  );
}
