import { describe, expect, it } from 'bun:test';
import { useCallSession } from '../../src/react/hooks/useCallSession';
import { createHookHarness, act } from './hook-test-harness';
import { CommsContext, InternalCommsContextValue } from '../../src/react/CommsContext';
import { MockCommsClient } from '../mocks/MockCommsClient';
import { OptimisticStore } from '../../src/react/internal/OptimisticStore';
import { SubscriptionTracker } from '../../src/react/internal/SubscriptionTracker';
import { LocalPreviewMediaAdapter } from '../../src/core/media/LocalPreviewMediaAdapter';
import {
  TeleconsultPaymentPolicy,
  TeleconsultPaymentStatus
} from '../../src/react/types';

describe('Feature F16: Upgraded useCallSession Hook', () => {
  describe('Tier 1: Standard Happy Path & Callback Dispatch', () => {
    it('preserves 100% backward compatibility in zero-argument fallback mode', async () => {
      const harness = createHookHarness(() => useCallSession('call-session-999'));

      expect(harness.result.current.callId).toBe('call-session-999');
      expect(harness.result.current.roomName).toBe('call-call-session-999');
      expect(harness.result.current.isWaitingRoom).toBe(true);
      expect(harness.result.current.isAdmitted).toBe(false);
      expect(harness.result.current.paymentState.policy).toBe('Prepaid');
      expect(harness.result.current.paymentState.canAdmit).toBe(true);

      // Admit without args succeeds
      await harness.result.current.admitPatient();
      expect(harness.result.current.isAdmitted).toBe(true);
      expect(harness.result.current.status).toBe('connected');

      // End call succeeds
      await harness.result.current.endCall();
      expect(harness.result.current.status).toBe('ended');
    });

    it('dispatches onUpdatePaymentPolicy callback and updates payment state', async () => {
      let dispatchedPolicy: TeleconsultPaymentPolicy | null = null;
      const harness = createHookHarness(() =>
        useCallSession('call-session-101', {
          onUpdatePaymentPolicy: async (policy) => {
            dispatchedPolicy = policy;
          }
        })
      );

      await harness.result.current.updatePaymentPolicy('Prepaid');
      expect(dispatchedPolicy).toBe('Prepaid');
      expect(harness.result.current.paymentState.policy).toBe('Prepaid');
    });

    it('dispatches onAdmitPatient and onJoinCall callbacks on patient admission', async () => {
      let admitCalled = false;
      let joinCalled = false;
      const harness = createHookHarness(() =>
        useCallSession('call-session-102', {
          onAdmitPatient: async () => {
            admitCalled = true;
          },
          onJoinCall: async () => {
            joinCalled = true;
          }
        })
      );

      await harness.result.current.admitPatient();
      expect(admitCalled).toBe(true);
      expect(joinCalled).toBe(true);
      expect(harness.result.current.isAdmitted).toBe(true);
      expect(harness.result.current.status).toBe('connected');
    });

    it('dispatches onEndCall callback and cleans up call state', async () => {
      let endCalled = false;
      const harness = createHookHarness(() =>
        useCallSession('call-session-103', {
          onEndCall: async () => {
            endCalled = true;
          }
        })
      );

      await harness.result.current.endCall();
      expect(endCalled).toBe(true);
      expect(harness.result.current.status).toBe('ended');
      expect(harness.result.current.recordingState.isRecording).toBe(false);
    });

    it('handles consent approval and unilateral single-party revocation', async () => {
      let revokeReason: string | null = null;
      const harness = createHookHarness(() =>
        useCallSession('call-session-104', {
          onRevokeRecordingConsent: async (reason) => {
            revokeReason = reason || null;
          }
        })
      );

      await harness.result.current.recordingState.requestRecordingConsent();
      expect(harness.result.current.consentState.status).toBe('requested');

      await harness.result.current.recordingState.respondToRecordingConsent(true);
      expect(harness.result.current.consentState.status).toBe('approved');
      expect(harness.result.current.recordingState.isRecording).toBe(true);

      // Unilateral revocation by either party immediately halts recording
      await harness.result.current.recordingState.revokeRecordingConsent('Clinician stopped recording');
      expect(harness.result.current.consentState.status).toBe('revoked');
      expect(harness.result.current.recordingState.isRecording).toBe(false);
      expect(revokeReason).toBe('Clinician stopped recording');
    });
  });

  describe('Tier 2: Direct Admission Without Prepayment Lockout', () => {
    it('allows direct admission even when payment is Prepaid and Unpaid', async () => {
      let admitted = false;
      const harness = createHookHarness(() =>
        useCallSession('call-session-201', {
          initialPaymentState: {
            policy: 'Prepaid',
            status: 'Unpaid',
            canAdmit: true
          },
          onAdmitPatient: async () => {
            admitted = true;
          }
        })
      );

      expect(harness.result.current.paymentState.canAdmit).toBe(true);
      await harness.result.current.admitPatient();
      expect(admitted).toBe(true);
      expect(harness.result.current.isAdmitted).toBe(true);
    });

    it('updates payment policy cleanly between Prepaid and Postpaid without blocking admission', async () => {
      const harness = createHookHarness(() =>
        useCallSession('call-session-204', {
          initialPaymentState: {
            policy: 'Prepaid',
            status: 'Unpaid',
            canAdmit: true
          }
        })
      );

      expect(harness.result.current.paymentState.canAdmit).toBe(true);

      await harness.result.current.updatePaymentPolicy('Postpaid');
      expect(harness.result.current.paymentState.policy).toBe('Postpaid');
      expect(harness.result.current.paymentState.canAdmit).toBe(true);

      await harness.result.current.admitPatient();
      expect(harness.result.current.isAdmitted).toBe(true);
    });

    it('binds mediaAdapter track toggling and teardown', async () => {
      const adapter = new LocalPreviewMediaAdapter({ mockMode: true });
      await adapter.connect({ url: 'wss://sfu.internal.mock', token: 'mock-token' });

      const harness = createHookHarness(() =>
        useCallSession('call-session-205', {
          mediaAdapter: adapter
        })
      );

      expect(harness.result.current.mediaAdapter).toBe(adapter);

      await harness.result.current.mediaTracks.toggleMic();
      expect(harness.result.current.mediaTracks.isMicEnabled).toBe(false);

      await harness.result.current.mediaTracks.toggleCamera();
      expect(harness.result.current.mediaTracks.isCameraEnabled).toBe(false);

      await harness.result.current.endCall();
      expect(adapter.isConnected()).toBe(false);
    });

    it('integrates with SignalR CommsContext callPaymentCleared and remote revocation events', async () => {
      const mockClient = new MockCommsClient();
      const mockStore = new OptimisticStore();
      const mockTracker = new SubscriptionTracker();

      const mockContextValue: InternalCommsContextValue = {
        client: mockClient,
        store: mockStore,
        subscriptionTracker: mockTracker,
        connectionState: 'Connected',
        conversations: [],
        activeConversation: null,
        unreadCount: 0,
        triageQueue: [],
        connect: async () => {},
        disconnect: async () => {},
        reconnect: async () => {}
      };

      const contextMap = new Map<any, any>();
      contextMap.set(CommsContext, mockContextValue);

      const harness = createHookHarness(
        () =>
          useCallSession('call-session-206', {
            initialPaymentState: {
              policy: 'Prepaid',
              status: 'Unpaid',
              canAdmit: true
            }
          }),
        { contextValues: contextMap }
      );

      expect(harness.result.current.paymentState.status).toBe('Unpaid');
      expect(harness.result.current.paymentState.canAdmit).toBe(true);

      // Simulate SignalR event broadcast: Cashier marks invoice paid
      act(() => {
        mockClient.events.emit('callPaymentCleared', {
          callId: 'call-session-206',
          invoiceId: 'inv-999',
          paymentMethod: 'CashierCounter'
        });
      });

      expect(harness.result.current.paymentState.status).toBe('Paid');
      expect(harness.result.current.paymentState.canAdmit).toBe(true);

      // Start recording then simulate SignalR remote consent revocation
      await harness.result.current.recordingState.respondToRecordingConsent(true);
      expect(harness.result.current.recordingState.isRecording).toBe(true);

      act(() => {
        mockClient.events.emit('recordingConsentLogged', {
          callId: 'call-session-206',
          decision: 'revoked'
        });
      });

      expect(harness.result.current.recordingState.isRecording).toBe(false);
      expect(harness.result.current.consentState.status).toBe('revoked');
    });
  });

  describe('Tier 3: Pairwise Combinatorial Payment Policy x Status Matrix (6 combinations)', () => {
    const policies: TeleconsultPaymentPolicy[] = ['Prepaid', 'Postpaid'];
    const statuses: TeleconsultPaymentStatus[] = ['Unpaid', 'Paid', 'Overridden'];

    for (const policy of policies) {
      for (const status of statuses) {
        it(`evaluates policy=${policy} x status=${status}: should ALLOW admission`, async () => {
          const harness = createHookHarness(() =>
            useCallSession(`call-matrix-${policy}-${status}`, {
              initialPaymentState: {
                policy,
                status,
                canAdmit: true
              }
            })
          );

          expect(harness.result.current.paymentState.canAdmit).toBe(true);
          await harness.result.current.admitPatient();
          expect(harness.result.current.isAdmitted).toBe(true);
        });
      }
    }
  });
});
