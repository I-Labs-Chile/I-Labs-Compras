import { useEffect, useState } from 'react';
import { fetchHealth } from './health';

export type ApiStatus = 'checking' | 'ok' | 'down';

export function useApiStatus(): ApiStatus {
  const [status, setStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    const controller = new AbortController();

    fetchHealth(controller.signal)
      .then(() => {
        setStatus('ok');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStatus('down');
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  return status;
}
