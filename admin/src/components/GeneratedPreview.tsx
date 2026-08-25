import {
  Box,
  Typography,
  Divider,
  Flex,
  Badge,
} from '@strapi/design-system';

type PreviewProps = {
  data: Record<string, unknown>;
};

function pickString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function isDynamicZoneArray(value: unknown): value is Array<Record<string, unknown>> {
  return (
    Array.isArray(value) &&
    value.some(
      (item) =>
        item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as { __component?: unknown }).__component === 'string'
    )
  );
}

export const GeneratedPreview = ({ data }: PreviewProps) => {
  const title =
    pickString(data.title) || pickString(data.name) || pickString(data.fullName);
  const slug = pickString(data.slug);
  const description = pickString(data.description);
  const seo =
    data.seo && typeof data.seo === 'object' && !Array.isArray(data.seo)
      ? (data.seo as Record<string, unknown>)
      : null;

  const dynamicZones = Object.entries(data).filter(([, value]) =>
    isDynamicZoneArray(value)
  ) as Array<[string, Array<Record<string, unknown>>]>;

  return (
    <Flex direction="column" alignItems="stretch" gap={4}>
      <Typography variant="delta">Generated content</Typography>

      <Flex gap={2} wrap="wrap">
        {title ? <Badge>{`Title: ${title}`}</Badge> : null}
        {slug ? <Badge>{`Slug: ${slug}`}</Badge> : null}
      </Flex>

      {description ? (
        <Box>
          <Typography variant="sigma" textColor="neutral600">
            Description
          </Typography>
          <Typography>{description}</Typography>
        </Box>
      ) : null}

      {seo ? (
        <Box>
          <Typography variant="sigma" textColor="neutral600">
            SEO
          </Typography>
          <Typography>
            {pickString(seo.title) || '—'}
            {' / '}
            {pickString(seo.description) || '—'}
          </Typography>
        </Box>
      ) : null}

      {dynamicZones.map(([fieldName, items]) => (
        <Box key={fieldName}>
          <Typography variant="sigma" textColor="neutral600">
            {fieldName} ({items.length})
          </Typography>
          <Flex direction="column" alignItems="flex-start" gap={1} paddingTop={2}>
            {items.map((item, index) => {
              const component =
                item && typeof item === 'object' && '__component' in item
                  ? String((item as { __component?: string }).__component)
                  : 'unknown';
              return (
                <Typography key={`${fieldName}-${component}-${index}`} textColor="neutral700">
                  {index + 1}. {component}
                </Typography>
              );
            })}
          </Flex>
        </Box>
      ))}

      <Divider />

      <Typography variant="sigma" textColor="neutral600">
        Full JSON preview
      </Typography>
      <Box
        background="neutral100"
        padding={4}
        hasRadius
        style={{ maxHeight: 420, overflow: 'auto' }}
      >
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            margin: 0,
            fontFamily: 'inherit',
            fontSize: '0.875rem',
          }}
        >
          {JSON.stringify(data, null, 2)}
        </pre>
      </Box>
    </Flex>
  );
};
