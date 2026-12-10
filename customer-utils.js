(() => {
  function normalizeName(name) {
    return String(name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[ʻʼ‘’`]/g, "'")
      .toLowerCase();
  }

  function normalizePhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length === 9 ? `998${digits}` : digits;
  }

  function findDuplicateCustomer(customers, name, phone, excludedId) {
    const normalizedName = normalizeName(name);
    const normalizedPhone = normalizePhone(phone);
    if (!Array.isArray(customers)) return null;

    for (const customer of customers) {
      if (!customer || customer.id === excludedId) continue;
      const sameName = Boolean(normalizedName && normalizeName(customer.name) === normalizedName);
      const existingPhone = normalizePhone(customer.phone);
      const samePhone = Boolean(normalizedPhone && existingPhone && existingPhone === normalizedPhone);
      if (sameName || samePhone) return { customer, sameName, samePhone };
    }
    return null;
  }

  window.qdCustomerUtils = { findDuplicateCustomer };
})();
