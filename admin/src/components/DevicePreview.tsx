import * as React from 'react';
import { Box, Flex, Typography } from '@strapi/design-system';

export type Device = 'desktop' | 'tablet' | 'mobile';
type Mode = 'side' | 'published' | 'draft';

/** Real viewport sizes: the site renders its true desktop / tablet / mobile layout, then we scale it down to fit. */
const DEVICES: Record<Device, { label: string; width: number; height: number }> = {
  desktop: { label: 'Десктоп', width: 1440, height: 900 },
  tablet: { label: 'Планшет', width: 768, height: 1024 },
  mobile: { label: 'Мобілка', width: 390, height: 844 },
};

const STATUS_LABEL = {
  published: 'До — опубліковано (зараз на сайті)',
  draft: 'Після — чернетка',
} as const;

function useWidth<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** An iframe with the real device width, scaled down to the available column width. */
const ScaledFrame = ({ src, device, title }: { src: string; device: Device; title: string }) => {
  const [ref, available] = useWidth<HTMLDivElement>();
  const { width, height } = DEVICES[device];
  const scale = available > 0 ? Math.min(1, available / width) : 0;
  return (
    <div ref={ref} style={{ width: '100%' }}>
      <div
        style={{
          width: width * scale,
          height: height * scale,
          margin: '0 auto',
          overflow: 'hidden',
          border: '1px solid #dcdce4',
          borderRadius: device === 'desktop' ? 6 : 16,
          background: '#fff',
        }}
      >
        {scale > 0 && (
          <iframe
            title={title}
            src={src}
            style={{ width, height, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', display: 'block' }}
          />
        )}
      </div>
    </div>
  );
};

const Segmented = <T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) => (
  <div style={{ display: 'inline-flex', border: '1px solid #dcdce4', borderRadius: 4, overflow: 'hidden' }}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        style={{
          padding: '6px 12px',
          fontSize: 13,
          border: 0,
          cursor: 'pointer',
          background: value === o.value ? '#4945ff' : '#fff',
          color: value === o.value ? '#fff' : '#32324d',
        }}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const DevicePreview = ({
  srcFor,
  reloadKey,
  publishedExists = true,
}: {
  srcFor: (status: 'published' | 'draft') => string;
  reloadKey: number;
  /** A page that was never published has no "before": show only the draft. */
  publishedExists?: boolean;
}) => {
  const [device, setDevice] = React.useState<Device>('desktop');
  const [mode, setMode] = React.useState<Mode>('side');
  const effective: Mode = publishedExists ? mode : 'draft';
  const statuses = effective === 'side' ? (['published', 'draft'] as const) : ([effective] as const);
  const { width, height } = DEVICES[device];

  return (
    <Box>
      <Flex gap={3} wrap="wrap" marginBottom={3}>
        <Segmented
          value={device}
          onChange={setDevice}
          options={(Object.keys(DEVICES) as Device[]).map((d) => ({ value: d, label: DEVICES[d].label }))}
        />
        {publishedExists ? (
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'side', label: 'Поруч' },
              { value: 'published', label: 'До' },
              { value: 'draft', label: 'Після' },
            ]}
          />
        ) : (
          <Typography variant="pi" textColor="neutral600">
            Ще не опубліковано — показуємо тільки чернетку
          </Typography>
        )}
        <Typography variant="pi" textColor="neutral500">
          {width}×{height}
        </Typography>
      </Flex>
      <Flex gap={3} alignItems="flex-start">
        {statuses.map((status) => (
          <Box key={status} flex="1" minWidth={0}>
            <Flex justifyContent="space-between" marginBottom={2}>
              <Typography variant="sigma" textColor="neutral600">
                {STATUS_LABEL[status]}
              </Typography>
              <a href={srcFor(status)} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                Відкрити ↗
              </a>
            </Flex>
            <ScaledFrame
              key={`${status}-${device}-${reloadKey}`}
              src={srcFor(status)}
              device={device}
              title={STATUS_LABEL[status]}
            />
          </Box>
        ))}
      </Flex>
    </Box>
  );
};
