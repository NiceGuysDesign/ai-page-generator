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
  Checkbox,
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

type Data = Record<string, unknown>;

type GenerateResponse = {
  success: boolean;
  data?: {
    uid: string;
    data: Data;
    translations?: Record<string, Data>;
    untranslated?: Record<string, string[]>;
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
    translations?: Array<{ locale: string; adminPath: string }>;
  };
  error?: { message?: string };
};

type EntrySummary = { documentId: string; title: string; locales: string[] };

type TranslateResult = {
  documentId: string;
  from: string;
  source: Data;
  translations: Record<string, Data>;
  untranslated: Record<string, string[]>;
  existing: Record<string, boolean>;
};

/** Toggle buttons for one or more locales. */
const LocalePicker = ({
  locales,
  exclude,
  value,
  onChange,
  label,
  hint,
}: {
  locales: LocaleItem[];
  exclude?: string;
  value: string[];
  onChange: (next: string[]) => void;
  label: string;
  hint?: string;
}) => {
  const options = locales.filter((l) => l.code !== exclude);
  if (options.length === 0) return null;
  return (
    <Field.Root name={label} hint={hint}>
      <Field.Label>{label}</Field.Label>
      <Flex gap={4} wrap="wrap" paddingTop={1}>
        {options.map((loc) => (
          <Checkbox
            key={loc.code}
            checked={value.includes(loc.code)}
            onCheckedChange={(checked: boolean | 'indeterminate') =>
              onChange(checked === true ? [...value, loc.code] : value.filter((c) => c !== loc.code))
            }
          >
            {`${loc.name} (${loc.code})`}
          </Checkbox>
        ))}
      </Flex>
      {hint ? <Field.Hint /> : null}
    </Field.Root>
  );
};

/** Main version + translations, one at a time. */
const LocaleTabs = ({
  versions,
  untranslated,
}: {
  versions: Array<{ code: string; label: string; data: Data }>;
  untranslated?: Record<string, string[]>;
}) => {
  const [active, setActive] = useState(versions[0]?.code ?? '');
  const current = versions.find((v) => v.code === active) ?? versions[0];
  if (!current) return null;
  const missing = untranslated?.[current.code] ?? [];
  return (
    <Flex direction="column" alignItems="stretch" gap={3}>
      {versions.length > 1 ? (
        <Flex gap={2}>
          {versions.map((v) => (
            <Button key={v.code} size="S" variant={v.code === current.code ? 'default' : 'tertiary'} onClick={() => setActive(v.code)}>
              {v.label}
            </Button>
          ))}
        </Flex>
      ) : null}
      {missing.length ? (
        <Alert variant="warning" closeLabel="Close" title="Kept in the source language">
          {missing.slice(0, 8).join(', ')}
          {missing.length > 8 ? ` and ${missing.length - 8} more` : ''}. Regenerate to try again, or edit in Content Manager.
        </Alert>
      ) : null}
      <GeneratedPreview data={current.data} />
    </Flex>
  );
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
  const [mode, setMode] = useState<'generate' | 'translate'>('generate');
  // generate: other locales to create together with the main one
  const [extraLocales, setExtraLocales] = useState<string[]>([]);
  const [generatedTranslations, setGeneratedTranslations] = useState<Record<string, Data>>({});
  const [generatedUntranslated, setGeneratedUntranslated] = useState<Record<string, string[]>>({});
  // translate existing
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [entryId, setEntryId] = useState('');
  const [targetLocales, setTargetLocales] = useState<string[]>([]);
  const [translating, setTranslating] = useState(false);
  const [translated, setTranslated] = useState<TranslateResult | null>(null);
  const [savingTranslations, setSavingTranslations] = useState(false);
  const [savedTranslations, setSavedTranslations] = useState<Array<{ locale: string; adminPath: string }> | null>(null);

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
          translateTo: selectedType?.localized ? extraLocales.filter((c) => c !== locale) : undefined,
        },
        { signal: ac.signal }
      );

      const payload = data as GenerateResponse;
      if (!payload.success || !payload.data?.data) {
        throw new Error(payload.error?.message || 'Generation failed');
      }

      setGenerated(payload.data.data);
      setGeneratedTranslations(payload.data.translations ?? {});
      setGeneratedUntranslated(payload.data.untranslated ?? {});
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
  }, [uid, prompt, locale, extraLocales, selectedType, post, toggleNotification]);

  const handleCreate = useCallback(async () => {
    if (!uid || !generated) return;

    setCreating(true);
    setError(null);
    try {
      const { data } = await post(`/${PLUGIN_ID}/create`, {
        uid,
        data: generated,
        locale: selectedType?.localized ? locale || undefined : undefined,
        translations: Object.keys(generatedTranslations).length ? generatedTranslations : undefined,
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
  }, [uid, generated, generatedTranslations, locale, selectedType, contentTypes, post, toggleNotification]);

  // ---------- translate an existing entry ----------

  const localizedTypes = useMemo(() => contentTypes.filter((ct) => ct.localized), [contentTypes]);
  const selectedEntry = entries.find((e) => e.documentId === entryId);

  const loadEntries = useCallback(
    async (typeUid: string) => {
      setEntries([]);
      setEntryId('');
      if (!typeUid) return;
      try {
        const { data } = await get(`/${PLUGIN_ID}/content-types/${encodeURIComponent(typeUid)}/entries`);
        const list = ((data as { data?: EntrySummary[] }).data ?? []) as EntrySummary[];
        setEntries(list);
        if (list.length === 1) setEntryId(list[0].documentId);
      } catch (err) {
        setError(getErrorMessage(err, 'Failed to load entries'));
      }
    },
    [get]
  );

  const handleTranslate = useCallback(async () => {
    if (!uid || !selectedEntry) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setTranslating(true);
    setError(null);
    setSavedTranslations(null);
    try {
      const { data } = await post(
        `/${PLUGIN_ID}/translate`,
        { uid, documentId: selectedEntry.documentId, from: locale, to: targetLocales.filter((c) => c !== locale) },
        { signal: ac.signal }
      );
      const payload = data as { success: boolean; data?: TranslateResult; error?: { message?: string } };
      if (!payload.success || !payload.data) throw new Error(payload.error?.message || 'Translation failed');
      setTranslated(payload.data);
    } catch (err) {
      if (ac.signal.aborted) setError('Translation cancelled');
      else {
        const message = getErrorMessage(err, 'Translation failed');
        setError(message);
        toggleNotification({ type: 'danger', message });
      }
    } finally {
      setTranslating(false);
      if (abortRef.current === ac) abortRef.current = null;
    }
  }, [uid, selectedEntry, locale, targetLocales, post, toggleNotification]);

  const handleSaveTranslations = useCallback(async () => {
    if (!translated) return;
    setSavingTranslations(true);
    setError(null);
    try {
      const { data } = await post(`/${PLUGIN_ID}/translations/save`, {
        uid,
        documentId: translated.documentId,
        from: translated.from,
        translations: translated.translations,
      });
      const payload = data as { success: boolean; data?: { saved: Array<{ locale: string; adminPath: string }> }; error?: { message?: string } };
      if (!payload.success || !payload.data) throw new Error(payload.error?.message || 'Save failed');
      setSavedTranslations(payload.data.saved);
      toggleNotification({ type: 'success', message: 'Translations saved as drafts.' });
      loadEntries(uid);
    } catch (err) {
      const message = getErrorMessage(err, 'Failed to save translations');
      setError(message);
      toggleNotification({ type: 'danger', message });
    } finally {
      setSavingTranslations(false);
    }
  }, [uid, translated, post, toggleNotification, loadEntries]);

  const switchMode = (next: 'generate' | 'translate') => {
    abortRef.current?.abort();
    setMode(next);
    setUid('');
    setGenerated(null);
    setCreated(null);
    setTranslated(null);
    setSavedTranslations(null);
    setEntries([]);
    setEntryId('');
    setError(null);
  };

  const localeName = (code: string) => locales.find((l) => l.code === code)?.name ?? code;

  return (
    <Page.Main>
      <Page.Title>AI Page Generator</Page.Title>
      <Box padding={8}>
        <Flex direction="column" alignItems="stretch" gap={2} paddingBottom={6}>
          <Typography variant="alpha">AI Page Generator</Typography>
          <Typography textColor="neutral600">
            Generate draft content for any Collection or Single Type from a text prompt, in one or several languages,
            or translate an existing entry.
          </Typography>
          {locales.length > 1 ? (
            <Flex gap={2} paddingTop={2}>
              <Button variant={mode === 'generate' ? 'default' : 'tertiary'} onClick={() => switchMode('generate')}>
                Generate new
              </Button>
              <Button variant={mode === 'translate' ? 'default' : 'tertiary'} onClick={() => switchMode('translate')}>
                Translate existing
              </Button>
            </Flex>
          ) : null}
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

            {mode === 'translate' ? (
              <Box background="neutral0" padding={6} shadow="filterShadow" hasRadius>
                <Flex direction="column" alignItems="stretch" gap={4}>
                  <Typography variant="delta">Which entry do you want to translate?</Typography>
                  {localizedTypes.length === 0 ? (
                    <Typography textColor="neutral600">
                      No localized content types. Enable Internationalization on a content type first.
                    </Typography>
                  ) : null}
                  <Field.Root name="translateType">
                    <Field.Label>Content type</Field.Label>
                    <SingleSelect
                      placeholder="Select content type"
                      value={uid}
                      onChange={(value: string | number) => {
                        setUid(String(value));
                        setTranslated(null);
                        setSavedTranslations(null);
                        loadEntries(String(value));
                      }}
                    >
                      {localizedTypes.map((ct) => (
                        <SingleSelectOption key={ct.uid} value={ct.uid}>
                          {`${ct.displayName} (${ct.kind === 'singleType' ? 'Single' : 'Collection'})`}
                        </SingleSelectOption>
                      ))}
                    </SingleSelect>
                  </Field.Root>
                  {uid ? (
                    <Field.Root name="entry">
                      <Field.Label>Entry</Field.Label>
                      <SingleSelect
                        placeholder={entries.length ? 'Select entry' : 'No entries yet'}
                        value={entryId}
                        onChange={(value: string | number) => {
                          setEntryId(String(value));
                          setTranslated(null);
                          setSavedTranslations(null);
                        }}
                      >
                        {entries.map((e) => (
                          <SingleSelectOption key={e.documentId} value={e.documentId}>
                            {`${e.title} · ${e.locales.join(', ')}`}
                          </SingleSelectOption>
                        ))}
                      </SingleSelect>
                    </Field.Root>
                  ) : null}
                  {selectedEntry ? (
                    <>
                      <Field.Root name="from">
                        <Field.Label>From</Field.Label>
                        <SingleSelect value={locale} onChange={(value: string | number) => setLocale(String(value))}>
                          {selectedEntry.locales.map((code) => (
                            <SingleSelectOption key={code} value={code}>
                              {`${localeName(code)} (${code})`}
                            </SingleSelectOption>
                          ))}
                        </SingleSelect>
                      </Field.Root>
                      <LocalePicker
                        label="Into"
                        locales={locales}
                        exclude={locale}
                        value={targetLocales}
                        onChange={setTargetLocales}
                        hint="Existing versions in these languages will be replaced (as drafts) when you save."
                      />
                      <Flex gap={2}>
                        <Button
                          onClick={handleTranslate}
                          loading={translating}
                          disabled={!selectedEntry.locales.includes(locale) || targetLocales.filter((c) => c !== locale).length === 0}
                        >
                          {translated ? 'Translate again' : 'Translate'}
                        </Button>
                        {translating ? (
                          <Button variant="danger-light" onClick={handleCancel}>
                            Cancel
                          </Button>
                        ) : null}
                      </Flex>
                    </>
                  ) : null}
                </Flex>
              </Box>
            ) : null}

            {mode === 'translate' && translated ? (
              <Box background="neutral0" padding={6} shadow="filterShadow" hasRadius>
                <Flex direction="column" alignItems="stretch" gap={4}>
                  <Typography textColor="neutral600">
                    Only texts come from the translation. Blocks, their order, links, slugs, enums, numbers and media are
                    copied from the source entry.
                  </Typography>
                  <LocaleTabs
                    versions={Object.entries(translated.translations).map(([code, data]) => ({
                      code,
                      label: `${localeName(code)} (${code})${translated.existing[code] ? ' · replaces existing' : ' · new'}`,
                      data,
                    }))}
                    untranslated={translated.untranslated}
                  />
                  <Flex gap={2}>
                    <Button variant="secondary" onClick={handleTranslate} disabled={translating || savingTranslations}>
                      Translate again
                    </Button>
                    <Button onClick={handleSaveTranslations} loading={savingTranslations} disabled={translating || Boolean(savedTranslations)}>
                      Save translations as drafts
                    </Button>
                  </Flex>
                  {savedTranslations ? (
                    <Alert variant="success" title="Translations saved as drafts" closeLabel="Close">
                      <Flex gap={2} wrap="wrap" paddingTop={2}>
                        {savedTranslations.map((s) => (
                          <LinkButton key={s.locale} href={`/admin${s.adminPath}`} variant="secondary" size="S">
                            {`Open ${s.locale} in Content Manager`}
                          </LinkButton>
                        ))}
                      </Flex>
                    </Alert>
                  ) : null}
                </Flex>
              </Box>
            ) : null}

            {mode === 'generate' ? (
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

                {selectedType?.localized ? (
                  <LocalePicker
                    label="Also create in"
                    locales={locales}
                    exclude={locale}
                    value={extraLocales}
                    onChange={setExtraLocales}
                    hint="The page is generated in the main locale, then translated. Structure, slugs and links stay the same in every language."
                  />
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

            ) : null}

            {mode === 'generate' && generated ? (
              <Box
                background="neutral0"
                padding={6}
                shadow="filterShadow"
                hasRadius
              >
                <LocaleTabs
                  key={JSON.stringify(Object.keys(generatedTranslations))}
                  versions={[
                    { code: locale || 'main', label: locale ? `${localeName(locale)} (${locale}) · main` : 'Main', data: generated },
                    ...Object.entries(generatedTranslations).map(([code, data]) => ({
                      code,
                      label: `${localeName(code)} (${code})`,
                      data,
                    })),
                  ]}
                  untranslated={generatedUntranslated}
                />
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

            {mode === 'generate' && created ? (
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
                  <Flex gap={2} wrap="wrap">
                    <LinkButton href={`/admin${created.adminPath}`} variant="secondary">
                      Open in Content Manager
                    </LinkButton>
                    {(created.translations ?? []).map((t) => (
                      <LinkButton key={t.locale} href={`/admin${t.adminPath}`} variant="tertiary">
                        {`Open ${t.locale}`}
                      </LinkButton>
                    ))}
                  </Flex>
                </Flex>
              </Alert>
            ) : null}
          </Flex>
        )}
      </Box>
    </Page.Main>
  );
};
