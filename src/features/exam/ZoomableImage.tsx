import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, ErrorState, LoadingState } from '../../components/ui';
import type { ImageRef } from '../../domain/catalogItem';
import { useImageUrl } from '../../hooks/useImageUrl';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
const STEP = 0.5;
/**
 * Široké obrázky se berou jako vykreslené pro dvojnásobnou hustotu pixelů, ale neklesnou pod tuto
 * šířku; běžný screenshot se tak nezmenší na polovinu.
 */
const DENSITY = 2;
const READABLE_WIDTH = 760;

const shownWidth = (natural: number) =>
  Math.max(natural / DENSITY, Math.min(natural, READABLE_WIDTH));

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Tlačítka přiblížení; patří k `ZoomableImage`. */
export function ZoomControls({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Přiblížení">
      <Button
        size="sm"
        className="px-2.5!"
        aria-label="Oddálit"
        disabled={zoom <= MIN_ZOOM}
        onClick={() => onZoom(clamp(zoom - STEP))}
      >
        −
      </Button>
      <Button
        size="sm"
        className="px-2! tabular-nums"
        aria-label={`Přiblížení ${Math.round(zoom * 100)} %, vrátit na 100 %`}
        onClick={() => onZoom(1)}
      >
        {Math.round(zoom * 100)} %
      </Button>
      <Button
        size="sm"
        className="px-2.5!"
        aria-label="Přiblížit"
        disabled={zoom >= MAX_ZOOM}
        onClick={() => onZoom(clamp(zoom + STEP))}
      >
        +
      </Button>
    </div>
  );
}

/** Obrázky jedné úlohy pod sebou: společné zadání a otázka, se stejným přiblížením. */
export function QuestionImages({
  images,
  alt,
  zoom,
  onZoom,
}: {
  images: readonly ImageRef[];
  /** Popis obrázku otázky; společné zadání dostane předponu. */
  alt: string;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {images.map((image, i) => {
        const shared = images.filter((x) => x.shared).length;
        const part = shared > 1 ? ` ${i + 1}` : '';
        return (
          <ZoomableImage
            key={`${image.testId}/${image.path}`}
            image={image}
            label={image.shared ? `Společné zadání${part}` : 'Zadání úlohy'}
            alt={image.shared ? `Společné zadání${part}: ${alt}` : alt}
            zoom={zoom}
            onZoom={onZoom}
          />
        );
      })}
    </div>
  );
}

/**
 * Obrázek otázky s přiblížením tlačítky i dvěma prsty. Posouvá se běžným posunem (vodorovně uvnitř
 * rámu, svisle stránkou). Přiblížení drží rodič, takže se obrázek ani odpovědi při něm nemění.
 */
export function ZoomableImage({
  image,
  label,
  alt,
  zoom,
  onZoom,
}: {
  image: ImageRef;
  label: string;
  alt: string;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const previousZoom = useRef(zoom);
  const [naturalWidth, setNaturalWidth] = useState<number | null>(null);
  const [broken, setBroken] = useState(false);
  const [round, setRound] = useState(0);
  const loaded = useImageUrl(image.testId, image.path, round);
  const failed = broken || loaded.failed;

  // Střed výřezu zůstane při změně přiblížení na místě.
  useLayoutEffect(() => {
    const el = frame.current;
    if (el && previousZoom.current !== zoom) {
      const ratio = zoom / previousZoom.current;
      el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2;
    }
    previousZoom.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let start: { distance: number; zoom: number } | null = null;
    const distance = (t: TouchList) =>
      Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const onStart = (event: TouchEvent) => {
      start =
        event.touches.length === 2
          ? { distance: distance(event.touches), zoom: previousZoom.current }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 2) return;
      event.preventDefault();
      onZoom(clamp((start.zoom * distance(event.touches)) / start.distance));
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
    };
  }, [onZoom]);

  return (
    <div>
      <div
        ref={frame}
        data-zoom-frame={zoom > 1 ? 'zoomed' : 'fit'}
        // Přiblížený obrázek jde posouvat šipkami.
        tabIndex={zoom > 1 ? 0 : undefined}
        role="region"
        aria-label={label}
        className="overflow-x-auto rounded-lg bg-white"
      >
        {failed ? (
          <ErrorState
            title="Obrázek úlohy se nepodařilo načíst"
            description={`${alt}: ${image.path}`}
            onRetry={() => {
              setBroken(false);
              setRound((n) => n + 1);
            }}
          />
        ) : loaded.url === null ? (
          <LoadingState label="Načítám obrázek…" />
        ) : (
          <img
            key={round}
            src={loaded.url}
            alt={alt}
            draggable={false}
            onLoad={(event) => setNaturalWidth(event.currentTarget.naturalWidth)}
            onError={() => setBroken(true)}
            className="mx-auto block h-auto max-w-none"
            style={{
              width: `calc(min(100%, ${shownWidth(naturalWidth ?? 1520)}px) * ${zoom})`,
            }}
          />
        )}
      </div>
    </div>
  );
}
