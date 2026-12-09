const MB = 1024 * 1024;
// Single source of truth for plan limits. Prices live in the frontend ("₹ --").
export const PLANS = {
  free:    { maxTransferBytes: 100 * MB,       historyLimit: 20,   ads: true,  reports: false },
  monthly: { maxTransferBytes: 5 * 1024 * MB,  historyLimit: 1000, ads: false, reports: true },
  yearly:  { maxTransferBytes: 5 * 1024 * MB,  historyLimit: 5000, ads: false, reports: true },
};
export const planFor = (name) => PLANS[name] || PLANS.free;
