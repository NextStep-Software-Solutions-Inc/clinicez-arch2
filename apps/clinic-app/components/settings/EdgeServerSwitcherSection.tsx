import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import {
  getApiBaseUrl,
  getStoredServerUrl,
  setStoredServerUrl,
} from '../../services/runtimeConfig';
import { normalizeServerUrl, probeServer } from '../../services/serverUrl';
import { useConnection } from '../connection/ConnectionGate';

export function validateClinicServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Server URL is required.';
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return 'Server URL must start with HTTP or HTTPS.';
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return 'Enter a valid server URL starting with HTTP or HTTPS.';
    }
  } catch {
    return 'Enter a valid server URL starting with HTTP or HTTPS.';
  }
  if (!normalizeServerUrl(trimmed)) {
    return 'Enter a valid server URL starting with HTTP or HTTPS.';
  }
  return null;
}

/**
 * Settings section for inspecting and switching the clinic server connection URL.
 */
export default function EdgeServerSwitcherSection() {
  const connection = useConnection();
  const [activeUrl, setActiveUrl] = useState<string | null>(getApiBaseUrl());
  const [storedUrl, setStoredUrl] = useState<string | null>(getStoredServerUrl());
  const [inputUrl, setInputUrl] = useState<string>(getStoredServerUrl() ?? getApiBaseUrl() ?? '');
  const [urlTouched, setUrlTouched] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{ reachable: boolean; message?: string } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const refreshState = useCallback(() => {
    const active = getApiBaseUrl();
    const stored = getStoredServerUrl();
    setActiveUrl(active);
    setStoredUrl(stored);
    setInputUrl(stored ?? active ?? '');
    setUrlTouched(false);
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  const urlError = useMemo(() => validateClinicServerUrl(inputUrl), [inputUrl]);
  const isUrlValid = urlError === null;

  const testConnection = async () => {
    setUrlTouched(true);
    if (!isUrlValid) return;
    const normalized = normalizeServerUrl(inputUrl);
    if (!normalized) return;

    setProbing(true);
    setProbeResult(null);
    try {
      const result = await probeServer(normalized);
      setProbeResult(result);
      if (result.reachable) {
        notify.success(`Server is reachable (HTTP ${result.status ?? 200}).`);
      } else {
        notify.error(result.message ?? 'Server is not reachable on this network.');
      }
    } catch {
      setProbeResult({ reachable: false, message: 'Connection test failed.' });
      notify.error('Could not reach the clinic server.');
    } finally {
      setProbing(false);
    }
  };

  const handleSave = async () => {
    setUrlTouched(true);
    if (!isUrlValid) return;
    const normalized = normalizeServerUrl(inputUrl);
    if (!normalized) return;

    setSaving(true);
    try {
      setStoredServerUrl(normalized);
      notify.success('Clinic server address updated. Reconnecting...');
      setEditing(false);
      refreshState();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save server address.';
      notify.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = () => {
    setStoredServerUrl(null);
    notify.info('Reset clinic server address to default.');
    setEditing(false);
    setProbeResult(null);
    refreshState();
  };

  const isCustomServer = Boolean(storedUrl);
  const baselineUrl = storedUrl ?? activeUrl ?? '';
  const isDirty = inputUrl.trim() !== baselineUrl.trim();

  return (
    <Card>
      <CardHeader
        title="Clinic Server Connection"
        subtitle="Inspect or switch the server address used by this workstation."
        rightAction={
          <Badge
            label={isCustomServer ? 'Custom Server' : 'Default Server'}
            variant={isCustomServer ? 'primary' : 'neutral'}
            size="sm"
          />
        }
      />
      <CardContent>
        <View style={styles.container}>
          <View style={styles.activeHostRow}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Current Server URL:
            </ThemedText>
            <ThemedText variant="bodyBold" color={theme.colors.primary}>
              {activeUrl || 'Not configured'}
            </ThemedText>
          </View>

          {editing ? (
            <View style={styles.form}>
              <Input
                label="Clinic server URL"
                required
                value={inputUrl}
                onChangeText={(val) => {
                  setInputUrl(val);
                  setProbeResult(null);
                  if (!urlTouched) setUrlTouched(true);
                }}
                onBlur={() => setUrlTouched(true)}
                error={urlTouched ? urlError || undefined : undefined}
                placeholder="Enter full server URL (HTTP or HTTPS)"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                helperText="Include HTTP for a local clinic server or HTTPS for a cloud host."
              />

              {probing ? (
                <View style={styles.probeRow}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    Testing connection to {inputUrl}…
                  </ThemedText>
                </View>
              ) : null}

              {probeResult && !probing ? (
                <View style={styles.probeRow}>
                  <Badge
                    label={probeResult.reachable ? 'Connection OK' : 'Unreachable'}
                    variant={probeResult.reachable ? 'success' : 'emergency'}
                    size="sm"
                  />
                  {probeResult.message ? (
                    <ThemedText
                      variant="small"
                      color={
                        probeResult.reachable
                          ? theme.colors.successText
                          : theme.colors.emergencyText
                      }
                    >
                      {probeResult.message}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.actionsRow}>
                <Button
                  title="Test Connection"
                  variant="secondary"
                  size="sm"
                  icon="refresh"
                  disabled={probing || saving || !isUrlValid}
                  loading={probing}
                  onPress={testConnection}
                />
                {isDirty || saving ? (
                  <Button
                    title="Save Server URL"
                    variant="primary"
                    size="sm"
                    icon="check"
                    disabled={probing || saving || !isUrlValid}
                    loading={saving}
                    onPress={handleSave}
                  />
                ) : null}
                <Button
                  title="Cancel"
                  variant="ghost"
                  size="sm"
                  disabled={probing || saving}
                  onPress={() => {
                    setEditing(false);
                    refreshState();
                  }}
                />
              </View>
            </View>
          ) : (
            <View style={styles.actionsRow}>
              <Button
                title={isCustomServer ? 'Change Server URL' : 'Use Custom Server'}
                icon="settings"
                variant="secondary"
                size="sm"
                onPress={() => setEditing(true)}
              />
              {isCustomServer ? (
                <Button
                  title="Reset to Default"
                  variant="ghost"
                  size="sm"
                  onPress={handleResetDefault}
                />
              ) : null}
              {connection.changeServer ? (
                <Button
                  title="Connection Setup"
                  variant="ghost"
                  size="sm"
                  onPress={connection.changeServer}
                />
              ) : null}
            </View>
          )}
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  activeHostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  form: {
    gap: theme.spacing.md,
    marginTop: theme.spacing.xs,
  },
  probeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
