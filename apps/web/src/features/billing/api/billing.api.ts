import type { BillingDTO, CheckoutDTO, CheckoutInput, MockPaymentInput, PaymentDTO } from "@imob/shared";
import { http } from "../../../shared/api/http";

export interface PaymentSyncDTO {
  payment: PaymentDTO;
  balance: number;
}

export const billingApi = {
  get: () => http.get<BillingDTO>("/billing").then((r) => r.data),
  checkout: (input: CheckoutInput) => http.post<CheckoutDTO>("/billing/checkout", input).then((r) => r.data),
  payment: (id: string) => http.get<PaymentDTO>(`/billing/payments/${id}`).then((r) => r.data),
  sync: (id: string) => http.post<PaymentSyncDTO>(`/billing/payments/${id}/sync`).then((r) => r.data),
  simulate: (id: string, input: MockPaymentInput) => http.post<PaymentSyncDTO>(`/billing/payments/${id}/simulate`, input).then((r) => r.data),
};
