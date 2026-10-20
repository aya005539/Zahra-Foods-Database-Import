import { useEffect } from 'react';

const APP_NAME = 'Zahra Foods';

/** Sets the document title for the current page, e.g. "Production | Zahra Foods". */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | ${APP_NAME}`;
  }, [title]);
}
