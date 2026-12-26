import { useEffect, useState } from 'react';
import { useServices } from '../app/services-context';
import { IMAGE_MIME } from '../domain/imageType';

export type ImageUrl = { url: string; failed: false } | { url: null; failed: boolean };

/**
 * `blob:` adresa obrázku uloženého v prohlížeči; po zavření se uvolní. `load` musí mít stabilní
 * identitu pro tentýž obrázek, `key` ho identifikuje.
 */
export function useBlobUrl(
  key: string,
  load: () => Promise<{ bytes: ArrayBuffer; type: keyof typeof IMAGE_MIME } | null>,
): ImageUrl {
  const [state, setState] = useState<{ key: string; value: ImageUrl } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    const done = (value: ImageUrl) => {
      if (!cancelled) setState({ key, value });
    };
    load().then(
      (image) => {
        if (cancelled) return;
        if (!image) return done({ url: null, failed: true });
        url = URL.createObjectURL(new Blob([image.bytes], { type: IMAGE_MIME[image.type] }));
        done({ url, failed: false });
      },
      () => done({ url: null, failed: true }),
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // `load` se mění s každým vykreslením; rozhoduje `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.value : { url: null, failed: false };
}

export function useImageUrl(testId: string, path: string, round = 0): ImageUrl {
  const { content } = useServices();
  return useBlobUrl(`${testId}/${path}#${round}`, () => content.loadImage(testId, path));
}
