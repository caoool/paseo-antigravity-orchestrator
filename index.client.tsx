import { useState } from "react";
import {
  useSettings,
  useWorkspaces,
  type PluginClientContext,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { preferences, pair } from "./shared/settings";

function Defaults({ host }: PluginSurfaceProps) {
  const state = useSettings(preferences);
  const [scope, select] = useState("");
  const groups = useWorkspaces({
    hosts: [host.id],
    where: (w) => !w.background,
    groupBy: (w) => ({ key: w.id, title: w.projectDisplayName + " / " + (w.title || w.name) }),
  });
  if (state.status !== "ready") {
    return (
      <SettingsCard>
        <SettingsRow label={state.status === "loading" ? "Loading defaults…" : state.error} />
      </SettingsCard>
    );
  }
  const scopes = [
    { label: "All workspaces on " + host.label, value: "" },
    ...groups.map((g) => ({ label: g.title ?? g.key, value: g.key })),
  ];
  const { host: global, workspaces } = state.values;
  const current = scope ? workspaces[scope] : global;
  const saved = current === undefined ? "inherit" : current ? "custom" : "acp";
  const save = (kind: string, value: { planner: string; executor: string } | null) => {
    const next = { ...workspaces };
    if (scope && kind === "inherit") delete next[scope];
    else if (scope) next[scope] = value;
    return state.save({ host: scope ? global : value, workspaces: next }, state.revision);
  };

  return (
    <>
      <SettingsSection title="Orchestrator defaults">
        <SettingsCard>
          <SettingsSelect
            label="Apply to"
            options={scopes}
            value={scope}
            onValueChange={select}
            disabled={state.saving}
          />
          <SettingsRow
            label="Session overrides take priority"
            hint="Open or reload an Antigravity agent after saving. Other providers and standalone models are unaffected."
          />
        </SettingsCard>
      </SettingsSection>
      <Editor
        key={scope + state.revision}
        workspace={Boolean(scope)}
        kind={saved}
        planner={current?.planner ?? global?.planner ?? ""}
        executor={current?.executor ?? global?.executor ?? ""}
        saving={state.saving}
        error={state.saveError}
        save={save}
      />
    </>
  );
}

interface Form {
  workspace: boolean;
  kind: string;
  planner: string;
  executor: string;
  saving: boolean;
  error: string | null;
  save(kind: string, value: { planner: string; executor: string } | null): Promise<boolean>;
}

function Editor(props: Form) {
  const [kind, choose] = useState(props.kind);
  const [planner, plan] = useState(props.planner);
  const [executor, execute] = useState(props.executor);
  const parsed = pair.safeParse({ planner: planner.trim(), executor: executor.trim() });
  const custom = kind === "custom";
  const invalid = custom && !parsed.success;
  const options = [
    ...(props.workspace ? [{ label: "Inherit host default", value: "inherit" }] : []),
    { label: "Built-in ACP", value: "acp" },
    { label: "Custom CLI pair", value: "custom" },
  ];

  return (
    <SettingsSection title="Model selection">
      <SettingsCard>
        <SettingsSelect label="Orchestrator" value={kind} onValueChange={choose} options={options} />
        {custom && (
          <>
            <SettingsInput
              label="Planner ID"
              initialValue={planner}
              placeholder="gemini-4-carbon-high"
              onChangeText={plan}
            />
            <SettingsInput
              label="Executor ID"
              initialValue={executor}
              placeholder="gemini-4-neon-xhigh"
              onChangeText={execute}
            />
            <SettingsRow
              label="Use IDs from agy models"
              hint="An unavailable pair keeps built-in ACP. Custom turns support text only and cannot show interactive approvals."
            />
          </>
        )}
        <SettingsAction
          label="Defaults"
          actionLabel={props.saving ? "Saving…" : "Save"}
          error={props.error ?? (invalid ? "Enter two model IDs without spaces." : null)}
          onPress={() => {
            void props.save(kind, custom && parsed.success ? parsed.data : null);
          }}
          disabled={invalid || props.saving}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({
    id: "defaults",
    title: "Orchestrator",
    icon: "Workflow",
    Component: Defaults,
  });
}
