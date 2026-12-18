import { useId, useRef, useState, type JSX } from "react";
import { Button } from "@workspace/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";

import { call } from "../bridge";
import type { LlmProvider, LlmSettings, Platform } from "../ipc";
import { PanelInput } from "../panel-input";
import { platformMeta } from "../platform";
import { useCommand } from "../use-command";
import { SettingRow } from "./setting-row";
import { useSetting } from "./use-setting";

const LLM_PROVIDER_ITEMS: { value: LlmProvider; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "gemini", label: "Gemini" },
  { value: "local", label: "Local (Ollama)" },
  { value: "custom", label: "Custom OpenAI" },
];

const LLM_PROVIDER_DEFAULTS: Record<
  Exclude<LlmProvider, "off">,
  { baseUrl: string; model: string; requiresKey: boolean }
> = {
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemini-2.5-flash",
    requiresKey: true,
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    requiresKey: true,
  },
  local: {
    baseUrl: "http://localhost:11434/v1",
    model: "e.g. qwen2.5:7b",
    requiresKey: false,
  },
  custom: {
    baseUrl: "https://api.example.com/v1",
    model: "e.g. gpt-4o-mini",
    requiresKey: false,
  },
};

/** AI settings tab: commit-message provider, model, endpoint URL, API key, and connection test. */
export function AiTab({
  llm,
  platform,
}: {
  llm: LlmSettings;
  platform: Platform;
}): JSX.Element {
  const meta = platformMeta(platform);
  const providerId = useId();
  const modelId = useId();
  const urlId = useId();
  const keyId = useId();
  const testId = useId();

  const providerSetting = useSetting("llmProvider");
  const modelSetting = useSetting("llmModel");
  const urlSetting = useSetting("llmBaseUrl");
  const keyCommand = useCommand();
  const testCommand = useCommand();
  const savingKeyRef = useRef(false);

  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [tested, setTested] = useState(false);

  const modelValue = modelDraft ?? llm.model;
  const urlValue = urlDraft ?? llm.baseUrl;
  const preset =
    llm.provider === "off" ? null : LLM_PROVIDER_DEFAULTS[llm.provider];

  async function commitModel(): Promise<void> {
    if (modelDraft === null) return;
    const next = modelDraft.trim();
    if (next === llm.model || (await modelSetting.set(next))) {
      setModelDraft(null);
      setTested(false);
    }
  }

  async function commitUrl(): Promise<void> {
    if (urlDraft === null) return;
    const next = urlDraft.trim();
    if (next === llm.baseUrl || (await urlSetting.set(next))) {
      setUrlDraft(null);
      setTested(false);
    }
  }

  async function saveKey(): Promise<void> {
    const next = keyDraft.trim();
    if (next === "" || savingKeyRef.current) return;
    savingKeyRef.current = true;
    try {
      if (await keyCommand.run(() => call("set_llm_api_key", { key: next }))) {
        setKeyDraft("");
        setTested(false);
      }
    } finally {
      savingKeyRef.current = false;
    }
  }

  async function clearKey(): Promise<void> {
    if (savingKeyRef.current) return;
    savingKeyRef.current = true;
    try {
      if (await keyCommand.run(() => call("set_llm_api_key", { key: null }))) {
        setKeyDraft("");
        setTested(false);
      }
    } finally {
      savingKeyRef.current = false;
    }
  }

  async function testConnection(): Promise<void> {
    setTested(false);
    if (await testCommand.run(() => call("test_llm"))) {
      setTested(true);
    }
  }

  return (
    <>
      <SettingRow
        id={providerId}
        label="Commit message AI"
        labelFor={`${providerId}-select`}
        description="On-demand commit messages written from your set diff via any OpenAI-compatible API."
        error={providerSetting.error}
        control={
          <Select
            items={LLM_PROVIDER_ITEMS}
            value={llm.provider}
            onValueChange={(next) => {
              setModelDraft(null);
              setUrlDraft(null);
              setTested(false);
              void providerSetting.set(next as LlmProvider);
            }}
          >
            <SelectTrigger id={`${providerId}-select`} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LLM_PROVIDER_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      {preset !== null && (
        <>
          <SettingRow
            id={modelId}
            label="Model"
            labelFor={`${modelId}-input`}
            description={
              preset.requiresKey
                ? `Leave blank to use ${preset.model}.`
                : "The model ID your endpoint serves."
            }
            error={modelSetting.error}
          >
            <PanelInput
              id={`${modelId}-input`}
              value={modelValue}
              placeholder={preset.model}
              onChange={(event) => setModelDraft(event.target.value)}
              onBlur={() => void commitModel()}
              onKeyDown={(event) => {
                if (event.key === "Enter") void commitModel();
              }}
              spellCheck={false}
            />
          </SettingRow>

          <SettingRow
            id={urlId}
            label="Endpoint URL"
            labelFor={`${urlId}-input`}
            description={
              llm.provider === "custom"
                ? "OpenAI-compatible base URL (dit appends /chat/completions)."
                : `Leave blank to use ${preset.baseUrl}.`
            }
            error={urlSetting.error}
          >
            <PanelInput
              id={`${urlId}-input`}
              value={urlValue}
              placeholder={preset.baseUrl}
              onChange={(event) => setUrlDraft(event.target.value)}
              onBlur={() => void commitUrl()}
              onKeyDown={(event) => {
                if (event.key === "Enter") void commitUrl();
              }}
              spellCheck={false}
            />
          </SettingRow>

          <SettingRow
            id={keyId}
            label="API key"
            labelFor={`${keyId}-input`}
            description={
              preset.requiresKey
                ? `Stored in ${meta.credentialStoreDescription}, never written to config.toml.`
                : `Optional for local servers. Stored in ${meta.credentialStoreDescription} when set.`
            }
            facts={
              llm.hasApiKey
                ? `Stored in ${meta.credentialStoreShort}`
                : undefined
            }
            error={keyCommand.error}
          >
            <div className="flex items-center gap-1.5">
              <PanelInput
                id={`${keyId}-input`}
                type="password"
                value={keyDraft}
                placeholder={
                  llm.hasApiKey
                    ? "Enter a new key to replace"
                    : preset.requiresKey
                      ? "Paste API key"
                      : "Optional"
                }
                onChange={(event) => setKeyDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void saveKey();
                }}
                spellCheck={false}
                autoComplete="off"
                className="flex-1"
              />
              <Button
                variant="outline"
                disabled={keyCommand.pending || keyDraft.trim() === ""}
                onClick={() => void saveKey()}
              >
                Save
              </Button>
              {llm.hasApiKey && (
                <Button
                  variant="ghost"
                  disabled={keyCommand.pending}
                  onClick={() => void clearKey()}
                >
                  Clear
                </Button>
              )}
            </div>
          </SettingRow>

          <SettingRow
            id={testId}
            label="Connection"
            description="Send a short test prompt to verify the model and credentials."
            facts={
              tested ? (
                <span role="status" className="text-art">
                  Connected
                </span>
              ) : undefined
            }
            error={testCommand.error}
            control={
              <Button
                variant="outline"
                disabled={testCommand.pending || !llm.ready}
                onClick={() => void testConnection()}
              >
                {testCommand.pending ? "Testing\u2026" : "Test"}
              </Button>
            }
          />
        </>
      )}
    </>
  );
}
