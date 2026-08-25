import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Flex,
  Typography,
  Textarea,
  SingleSelect,
  SingleSelectOption,
  Alert,
  Loader,
  LinkButton,
  Field,
} from '@strapi/design-system';
import { Page, useFetchClient, useNotification } from '@strapi/strapi/admin';

import { PLUGIN_ID } from '../pluginId';
import { GeneratedPreview } from '../components/GeneratedPreview';

type ContentTypeSummary = {
  uid: string;
  kind: 'collectionType' | 'singleType';
  displayName: string;
  draftAndPublish: boolean;
  localized: boolean;
};

type LocaleItem = {
  code: string;
  name: string;
  isDefault?: boolean;
};

type GenerateResponse = {
  success: boolean;
  data?: {
    uid: string;
    data: Record<string, unknown>;
  };
  error?: { message?: string };
};

type CreateResponse = {
  success: boolean;
  data?: {
    uid: string;
    documentId: string;
    slug?: string;
    title?: string;
    locale?: string;
    adminPath: string;
    status: string;
  };
  error?: { message?: string };
};

function getErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== 'object') return fallback;
  const err = error as {
    response?: { data?: { error?: { message?: string }; message?: string } };
    message?: string;
  };
  return (
    err.response?.data?.error?.message ||
    err.response?.data?.message ||
    err.message ||
    fallback
  );
}

export const HomePage = () => {
  const { get, post } = useFetchClient();
  const { toggleNotification } = useNotification();

  const [contentTypes, setContentTypes] = useState<ContentTypeSummary[]>([]);
  const [locales, setLocales] = useState<LocaleItem[]>([]);
  const [uid, setUid] = useState<string>('');
  const [locale, setLocale] = useState<string>('');
  const [prompt, setPrompt] = useState('');
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [creating, setCreating] = useState(false);
  const [generated, setGenerated] = useState<Record<string, unknown> | null>(null);
  const [created, setCreated] = useState<CreateResponse['data'] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const selectedType = useMemo(
    () => contentTypes.find((ct) => ct.uid === uid),
    [contentTypes, uid]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [typesResult, localesResult] = await Promise.all([
          get(`/${PLUGIN_ID}/content-types`) as Promise<{
            data?: { data?: ContentTypeSummary[] };
          }>,
          get('/i18n/locales')
            .then((res) => res as { data?: LocaleItem[] })
            .catch(() => ({ data: [] as LocaleItem[] })),
        ]);

        if (cancelled) return;

        const list = Array.isArray(typesResult?.data?.data)
          ? typesResult.data.data
          : [];
        setContentTypes(list);
        // Do not auto-pick a CT — wrong default caused entries to land in unexpected types.
        setUid('');

        const localeList = Array.isArray(localesResult.data)
          ? localesResult.data
          : [];
        setLocales(localeList);
        const defaultLocale =
          localeList.find((l) => l.isDefault)?.code ||
          localeList[0]?.code ||
          'en';
        setLocale(defaultLocale);
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, 'Failed to load content types'));
        }
      } finally {
        if (!cancelled) setLoadingTypes(false);
      }
    })();

    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [get]);

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerating(false);
    setError('Generation cancelled');
  }, []);

  const handleGenerate = useCallback(async () => {
    if (!uid) {
      toggleNotification({ type: 'warning', message: 'Select a content type' });
      return;
    }
    if (!prompt.trim()) {
      toggleNotification({ type: 'warning', message: 'Enter a prompt' });
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setGenerating(true);
    setError(null);
    setCreated(null);

    try {
      const { data } = await post(
        `/${PLUGIN_ID}/generate`,
        {
          uid,
          prompt: prompt.trim(),
          locale: selectedType?.localized ? locale || undefined : undefined,
          mode: 'create',
        },
        { signal: ac.signal }
      );

      const payload = data as GenerateResponse;
      if (!payload.success || !payload.data?.data) {
        throw new Error(payload.error?.message || 'Generation failed');
      }

      setGenerated(payload.data.data);
      toggleNotification({
        type: 'success',
        message: 'Content generated. Review the preview, then create a draft.',
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'CanceledError' || ac.signal.aborted) {
        setError('Generation cancelled');
      } else {
        const message = getErrorMessage(err, 'Generation failed');
        setError(message);
        toggleNotification({ type: 'danger', message });
      }
    } finally {
      setGenerating(false);
      if (abortRef.current === ac) abortRef.current = null;
    }
  }, [uid, prompt, locale, selectedType, post, toggleNotification]);

  const handleCreate = useCallback(async () => {
    if (!uid || !generated) return;

    setCreating(true);
    setError(null);
    try {
      const { data } = await post(`/${PLUGIN_ID}/create`, {
        uid,
        data: generated,
        locale: selectedType?.localized ? locale || undefined : undefined,
      });

      const payload = data as CreateResponse;
      if (!payload.success || !payload.data) {
        throw new Error(payload.error?.message || 'Create failed');
      }

      setCreated(payload.data);
      const typeLabel =
        contentTypes.find((ct) => ct.uid === payload.data?.uid)?.displayName ||
        payload.data.uid;
      toggleNotification({
        type: 'success',
        message: `Draft created in “${typeLabel}” (${payload.data.documentId})`,
      });
    } catch (err) {
      const message = getErrorMessage(err, 'Failed to create draft');
      setError(message);
      toggleNotification({ type: 'danger', message });
    } finally {
      setCreating(false);
    }
  }, [uid, generated, locale, selectedType, contentTypes, post, toggleNotification]);

  return (
    <Page.Main>
      <Page.Title>AI Page Generator</Page.Title>
      <Box padding={8}>
        <Flex direction="column" alignItems="stretch" gap={2} paddingBottom={6}>
          <Typography variant="alpha">AI Page Generator</Typography>
          <Typography textColor="neutral600">
            Generate draft content for any Collection or Single Type from a text prompt.
          </Typography>
        </Flex>
        {loadingTypes ? (
          <Flex justifyContent="center" padding={8}>
            <Loader>Loading content types…</Loader>
          </Flex>
        ) : (
          <Flex direction="column" alignItems="stretch" gap={6}>
            {error ? (
              <Alert closeLabel="Close" variant="danger" onClose={() => setError(null)}>
                {error}
              </Alert>
            ) : null}

            <Box
              background="neutral0"
              padding={6}
              shadow="filterShadow"
              hasRadius
            >
              <Flex direction="column" alignItems="stretch" gap={4}>
                <Typography variant="delta">What do you want to create?</Typography>

                <Field.Root name="contentType">
                  <Field.Label>Content type</Field.Label>
                  <SingleSelect
                    placeholder="Select content type"
                    value={uid}
                    onChange={(value: string | number) => {
                      setUid(String(value));
                      setGenerated(null);
                      setCreated(null);
                    }}
                  >
                    {contentTypes.map((ct) => (
                      <SingleSelectOption key={ct.uid} value={ct.uid}>
                        {`${ct.displayName} (${ct.kind === 'singleType' ? 'Single' : 'Collection'})`}
                      </SingleSelectOption>
                    ))}
                  </SingleSelect>
                </Field.Root>

                {selectedType?.localized ? (
                  <Field.Root name="locale">
                    <Field.Label>Locale</Field.Label>
                    <SingleSelect
                      value={locale}
                      onChange={(value: string | number) => setLocale(String(value))}
                    >
                      {locales.map((loc) => (
                        <SingleSelectOption key={loc.code} value={loc.code}>
                          {`${loc.name} (${loc.code})`}
                        </SingleSelectOption>
                      ))}
                    </SingleSelect>
                  </Field.Root>
                ) : null}

                <Field.Root name="prompt">
                  <Field.Label>Prompt</Field.Label>
                  <Textarea
                    placeholder="Describe the page or entry you want to generate…"
                    value={prompt}
                    onChange={(e: { target: { value: string } }) => setPrompt(e.target.value)}
                    disabled={generating}
                  />
                </Field.Root>
                <Flex gap={2}>
                  <Button onClick={handleGenerate} loading={generating} disabled={!uid}>
                    {generated ? 'Regenerate' : 'Generate Page'}
                  </Button>
                  {generating ? (
                    <Button variant="danger-light" onClick={handleCancel}>
                      Cancel
                    </Button>
                  ) : null}
                </Flex>

                {generating ? (
                  <Flex gap={2} alignItems="center">
                    <Loader small />
                    <Typography textColor="neutral600">
                      Generating structured content…
                    </Typography>
                  </Flex>
                ) : null}
              </Flex>
            </Box>

            {generated ? (
              <Box
                background="neutral0"
                padding={6}
                shadow="filterShadow"
                hasRadius
              >
                <GeneratedPreview data={generated} />
                <Flex gap={2} paddingTop={4}>
                  <Button
                    variant="secondary"
                    onClick={handleGenerate}
                    disabled={generating || creating}
                  >
                    Regenerate
                  </Button>
                  <Button onClick={handleCreate} loading={creating} disabled={generating}>
                    Create Page
                  </Button>
                </Flex>
              </Box>
            ) : null}

            {created ? (
              <Alert variant="success" title="Draft created" closeLabel="Close">
                <Flex direction="column" alignItems="flex-start" gap={2}>
                  <Typography>
                    {`Content type: ${
                      contentTypes.find((ct) => ct.uid === created.uid)?.displayName ||
                      created.uid
                    }`}
                  </Typography>
                  <Typography textColor="neutral600">{created.uid}</Typography>
                  <Typography>{`Document ID: ${created.documentId}`}</Typography>
                  {created.locale ? (
                    <Typography>{`Locale: ${created.locale}`}</Typography>
                  ) : null}
                  {created.slug ? <Typography>{`Slug: ${created.slug}`}</Typography> : null}
                  {created.title ? <Typography>{`Title: ${created.title}`}</Typography> : null}
                  <Typography>
                    Status: <strong>draft</strong> — open Content Manager for that type (not
                    another collection), then Publish manually.
                  </Typography>
                  <LinkButton
                    href={`/admin${created.adminPath}`}
                    variant="secondary"
                  >
                    Open in Content Manager
                  </LinkButton>
                </Flex>
              </Alert>
            ) : null}
          </Flex>
        )}
      </Box>
    </Page.Main>
  );
};
