import { describe, expect, test } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import {
  computeBillingDiscount,
  getPaymentReferenceCopy,
  parseOptionalNonNegativeNumber,
  requiresPaymentReference,
} from '../utils/billingUtils';

describe('Billing PhilHealth Ceiling, Non-Cash Reference Validation & Mobile ActionMenu Consolidation', () => {
  describe('PhilHealth coverage percentage and benefit ceiling computation', () => {
    test('defaults to 100% uncapped PhilHealth coverage when no limit is set', () => {
      const res = computeBillingDiscount({
        grossAmount: 1500,
        discountType: 'PhilHealthKonsulta',
      });
      expect(res.discountAmount).toBe(1500);
      expect(res.netAmount).toBe(0);
      expect(res.effectivePercentage).toBe(100);
      expect(res.ceilingApplied).toBe(false);
    });

    test('caps 100% PhilHealth discount at peso ceiling and leaves patient co-pay balance', () => {
      const res = computeBillingDiscount({
        grossAmount: 2000,
        discountType: 'PhilHealthKonsulta',
        philHealthCoveragePct: '100',
        philHealthCeilingCap: '1700',
      });
      expect(res.discountAmount).toBe(1700);
      expect(res.netAmount).toBe(300);
      expect(res.effectivePercentage).toBe(85);
      expect(res.ceilingApplied).toBe(true);
      expect(res.appliedCap).toBe(1700);
    });

    test('applies partial PhilHealth coverage percentage when below ceiling cap', () => {
      const res = computeBillingDiscount({
        grossAmount: 1000,
        discountType: 'PhilHealthKonsulta',
        philHealthCoveragePct: '80',
        philHealthCeilingCap: '1700',
      });
      expect(res.discountAmount).toBe(800);
      expect(res.netAmount).toBe(200);
      expect(res.effectivePercentage).toBe(80);
      expect(res.ceilingApplied).toBe(false);
    });

    test('caps partial PhilHealth percentage when percentage amount exceeds peso ceiling', () => {
      const res = computeBillingDiscount({
        grossAmount: 3000,
        discountType: 'PhilHealthKonsulta',
        philHealthCoveragePct: '80',
        philHealthCeilingCap: '1500',
      });
      expect(res.discountAmount).toBe(1500);
      expect(res.netAmount).toBe(1500);
      expect(res.effectivePercentage).toBe(50);
      expect(res.ceilingApplied).toBe(true);
    });

    test('preserves exact 20% statutory discounts for Senior Citizen and PWD', () => {
      const senior = computeBillingDiscount({ grossAmount: 650, discountType: 'SeniorCitizen' });
      const pwd = computeBillingDiscount({ grossAmount: 333.33, discountType: 'Pwd' });
      expect(senior).toEqual({
        requestedPercentage: 20,
        effectivePercentage: 20,
        discountAmount: 130,
        netAmount: 520,
        ceilingApplied: false,
      });
      expect(pwd.discountAmount).toBe(66.67);
      expect(pwd.netAmount).toBe(266.66);
    });

    test('handles blank, negative, and malformed numeric inputs safely', () => {
      expect(parseOptionalNonNegativeNumber('')).toBeUndefined();
      expect(parseOptionalNonNegativeNumber('  ')).toBeUndefined();
      expect(parseOptionalNonNegativeNumber('-50')).toBeUndefined();
      expect(parseOptionalNonNegativeNumber('abc')).toBeUndefined();
      expect(parseOptionalNonNegativeNumber('1700.555')).toBe(1700.56);
    });
  });

  describe('Mandatory reference number validation for all non-cash tenders', () => {
    test('does not require a reference number for Cash', () => {
      expect(requiresPaymentReference('Cash')).toBe(false);
    });

    test('requires a reference number for every non-cash payment method', () => {
      for (const method of ['GCash', 'Maya', 'CreditCard', 'DebitCard', 'PhilHealthKonsulta', 'HmoInsurance'] as const) {
        expect(requiresPaymentReference(method)).toBe(true);
        const copy = getPaymentReferenceCopy(method);
        expect(copy.label.length).toBeGreaterThan(0);
        expect(copy.missingError.length).toBeGreaterThan(0);
        expect(copy.settleBlockedHint.length).toBeGreaterThan(0);
        expect(copy.toastTitle.length).toBeGreaterThan(0);
      }
    });

    test('provides tailored method-specific labels for GCash, Maya, Card, and PhilHealth', () => {
      expect(getPaymentReferenceCopy('GCash').label).toContain('GCash');
      expect(getPaymentReferenceCopy('Maya').label).toContain('Maya');
      expect(getPaymentReferenceCopy('CreditCard').label).toContain('Card');
      expect(getPaymentReferenceCopy('PhilHealthKonsulta').settleBlockedHint).toBe(
        'Enter the PhilHealth transaction or claim number above to enable settlement.'
      );
    });
  });

  describe('Billing screen integration contracts', () => {
    const billingSource = fs.readFileSync(
      path.resolve(__dirname, '../navigation/screens/Billing.screen.tsx'),
      'utf-8'
    );

    test('consolidates mobile action buttons into canonical ActionMenu across Billing surfaces', () => {
      expect(billingSource).toContain('ActionMenu');
      expect(billingSource).toContain('paid-receipt-actions-');
      expect(billingSource).toContain('unpaid-bill-actions-');
      expect(billingSource).toContain('billing-invoice-actions-menu');
      expect(billingSource).toContain('billing-settle-more-actions');
      expect(billingSource).toContain('receipt-modal-actions-menu');
    });

    test('enforces required non-cash reference number in input, disabled state, and submit handler', () => {
      expect(billingSource).toContain('testID="billing-reference-number-input"');
      expect(billingSource).toContain('testID="billing-reference-required-hint"');
      expect(billingSource).toContain('isMissingRequiredReference');
      expect(billingSource).toContain('requiresPaymentReference(paymentMethod)');
    });

    test('renders PhilHealth coverage % and ceiling cap controls and forwards both to Clinic API', () => {
      expect(billingSource).toContain('testID="billing-philhealth-ceiling-panel"');
      expect(billingSource).toContain('testID="billing-philhealth-coverage-pct"');
      expect(billingSource).toContain('testID="billing-philhealth-ceiling-cap"');
      expect(billingSource).toContain('customDiscountPercentage: philHealthCustomPctParam');
      expect(billingSource).toContain('discountAmountCap: philHealthCapParam');
    });

    test('CardHeader centers icon and title vertically when subtitle is omitted and top-aligns when subtitle is present', () => {
      const cardSource = fs.readFileSync(
        path.resolve(__dirname, '../components/ui/Card.tsx'),
        'utf-8'
      );
      expect(cardSource).toContain('const hasSubtitle = Boolean(subtitle);');
      expect(cardSource).toContain('hasSubtitle && styles.headerWithSubtitle');
      expect(cardSource).toContain('hasSubtitle && styles.titleRowWithSubtitle');
      expect(cardSource).toContain('hasSubtitle && styles.headerIconWithSubtitle');
    });
  });
});
