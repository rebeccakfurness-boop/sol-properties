// Starting set-up for each of the three dashboards. Everything here can be
// edited inside the app (Settings, Chart of accounts, Tax); these are only the
// defaults a brand-new file starts with.
//
// Tax rates and due dates are sensible starting points for Indonesia / New
// Zealand. Confirm them with your accountant or tax consultant.

export const DASHBOARDS = {
  dsl: {
    id: 'dsl',
    title: 'Destination South Lombok',
    subtitle: 'Construction projects',
    module: 'projects',
  },
  villa: {
    id: 'villa',
    title: 'Serangan Sands Villa',
    subtitle: 'Villa accommodation',
    module: 'bookings',
  },
  family: {
    id: 'family',
    title: 'Berryman Family',
    subtitle: 'Personal finances',
    module: 'family',
  },
};

export const CURRENCIES = ['IDR', 'USD', 'AUD', 'NZD', 'EUR', 'GBP', 'SGD'];

const A = (code, name, type, extra = {}) => ({ id: `a${code}`, code: String(code), name, type, ...extra });

const COMMON_BS = [
  A(610, 'Accounts Receivable', 'current_asset', { system: 'ar' }),
  A(620, 'Prepayments', 'current_asset'),
  A(690, 'Transfers clearing', 'current_asset', { system: 'transfer' }),
  A(800, 'Accounts Payable', 'current_liability', { system: 'ap' }),
  A(820, 'Tax payable (PPN / PB1 / GST)', 'current_liability', { system: 'tax' }),
  A(960, 'Retained Earnings', 'equity', { system: 'retained' }),
  A(965, 'Opening Balance Equity', 'equity', { system: 'opening' }),
  A(970, 'Owner Funds Introduced', 'equity'),
  A(980, 'Owner Drawings', 'equity'),
];

function base(dash, settings, accounts, taxRates, extra) {
  return {
    schema: 1,
    dashboard: dash,
    createdAt: new Date().toISOString().slice(0, 10),
    settings: {
      name: DASHBOARDS[dash].title,
      legalName: '',
      taxNumber: '',
      address: '',
      email: '',
      phone: '',
      fyStartMonth: 1,
      invoicePrefix: 'INV-',
      nextInvoiceNo: 1001,
      paymentTermsDays: 14,
      fxRates: { USD: 16000, AUD: 10500, NZD: 9500, EUR: 17500, GBP: 20500, SGD: 12300 },
      ...settings,
    },
    accounts: [...accounts, ...COMMON_BS].sort((a, b) => a.code.localeCompare(b.code)),
    taxRates,
    turnoverTaxes: [],
    taxObligations: [],
    filings: [],
    bankAccounts: [],
    bankTx: [],
    contacts: [],
    invoices: [],
    journals: [],
    recurring: [],
    rules: [],
    projects: [],
    units: [],
    bookings: [],
    budgets: [],
    goals: [],
    assets: [],
    ...extra,
  };
}

// Berryman Family: personal + family trust. `ird` says where each account goes on the IR3 / IR6.
const FAMILY_ACCOUNTS = [
  A(200, 'Salary & Wages', 'revenue', { ird: 'salary' }),
  A(205, 'NZ Superannuation & Pensions', 'revenue', { ird: 'salary' }),
  A(210, 'Business Distributions (DSL / Villa)', 'revenue', { ird: 'overseas' }),
  A(215, 'Self-employed / Contracting Income', 'revenue', { ird: 'business' }),
  A(220, 'Rental Income', 'revenue', { ird: 'rental' }),
  A(225, 'Overseas Income (other)', 'revenue', { ird: 'overseas' }),
  A(230, 'Dividends & Investment Income', 'revenue', { ird: 'dividends' }),
  A(235, 'Distributions Received from Family Trust', 'revenue', { ird: 'trust_received' }),
  A(240, 'Interest', 'other_income', { ird: 'interest' }),
  A(250, 'Gifts & Settlements Received', 'other_income', { ird: 'excluded' }),
  A(255, 'Tax Refunds', 'other_income', { ird: 'excluded' }),
  A(260, 'Other Income', 'revenue', { ird: 'other' }),
  A(300, 'Rental — Interest on Loan', 'expense', { ird: 'rental_exp' }),
  A(304, 'Rental — Rates & Body Corporate', 'expense', { ird: 'rental_exp' }),
  A(308, 'Rental — Insurance', 'expense', { ird: 'rental_exp' }),
  A(312, 'Rental — Repairs & Maintenance', 'expense', { ird: 'rental_exp' }),
  A(316, 'Rental — Property Management & Letting Fees', 'expense', { ird: 'rental_exp' }),
  A(320, 'Rental — Depreciation (chattels)', 'expense', { ird: 'rental_exp' }),
  A(330, 'Business / Contracting Expenses', 'expense', { ird: 'business_exp' }),
  A(340, 'Accountancy & Tax Agent Fees', 'expense', { ird: 'deductible' }),
  A(344, 'Income Protection Insurance', 'expense', { ird: 'deductible' }),
  A(350, 'Trust Administration & Trustee Fees', 'expense', { ird: 'deductible' }),
  A(355, 'Distributions to Beneficiaries', 'expense', { ird: 'distribution' }),
  A(400, 'Groceries', 'expense', { ird: 'private' }),
  A(404, 'Dining Out & Takeaways', 'expense', { ird: 'private' }),
  A(408, 'Rent / Mortgage Interest (home)', 'expense', { ird: 'private' }),
  A(412, 'Power, Water & Gas', 'expense', { ird: 'private' }),
  A(416, 'Phone & Internet', 'expense', { ird: 'private' }),
  A(420, 'Insurance (home, contents, health, life)', 'expense', { ird: 'private' }),
  A(424, 'Health & Medical', 'expense', { ird: 'private' }),
  A(428, 'School & Education', 'expense', { ird: 'private' }),
  A(432, 'Kids Activities & Childcare', 'expense', { ird: 'private' }),
  A(436, 'Transport & Fuel', 'expense', { ird: 'private' }),
  A(440, 'Vehicle Maintenance', 'expense', { ird: 'private' }),
  A(444, 'Travel & Holidays', 'expense', { ird: 'private' }),
  A(448, 'Clothing', 'expense', { ird: 'private' }),
  A(452, 'Entertainment & Subscriptions', 'expense', { ird: 'private' }),
  A(456, 'Gifts & Donations', 'expense', { ird: 'private' }),
  A(460, 'Household & Furnishings', 'expense', { ird: 'private' }),
  A(464, 'Personal Care', 'expense', { ird: 'private' }),
  A(468, 'Pets', 'expense', { ird: 'private' }),
  A(472, 'Bank Fees', 'expense', { ird: 'private' }),
  A(476, 'Personal Income Tax', 'expense', { ird: 'tax' }),
  A(480, 'Visas & Immigration (KITAS)', 'expense', { ird: 'private' }),
  A(490, 'Miscellaneous', 'expense', { ird: 'private' }),
  A(630, 'Loans to Beneficiaries / Related Parties', 'current_asset'),
  A(700, 'Investments', 'fixed_asset'),
  A(705, 'Shares in Companies (DSL / Villa)', 'fixed_asset'),
  A(710, 'Property', 'fixed_asset'),
  A(715, 'Rental Property', 'fixed_asset'),
  A(720, 'Vehicles', 'fixed_asset'),
  A(730, 'KiwiSaver / Superannuation', 'fixed_asset'),
  A(810, 'Beneficiary Current Accounts', 'current_liability'),
  A(815, 'Current Accounts — between family & trust', 'current_liability', { description: 'Money one person or the trust received or paid on behalf of another. Created automatically when a bank line is coded to someone other than the bank account owner.' }),
  A(825, 'Income Tax Payable (IRD)', 'current_liability'),
  A(850, 'Credit Cards', 'current_liability'),
  A(900, 'Mortgage', 'liability'),
  A(905, 'Advances from Settlors', 'liability'),
  A(910, 'Other Loans', 'liability'),
  A(950, 'Trust Capital & Settlements', 'equity'),
];

const FAMILY_ENTITIES = [
  { id: 'mark', name: 'Mark Berryman', type: 'individual', ird: '', agent: '' },
  { id: 'liz', name: 'Elizabeth Berryman', type: 'individual', ird: '', agent: '' },
  { id: 'trust', name: 'Berryman Family Trust', type: 'trust', ird: '', agent: '' },
];

export function presetFor(dash) {
  if (dash === 'dsl') return base('dsl', { baseCurrency: 'IDR', invoicePrefix: 'DSL-' }, [
    A(200, 'Construction Contract Revenue', 'revenue', { taxRateId: 'ppn11' }),
    A(210, 'Variations Revenue', 'revenue', { taxRateId: 'ppn11' }),
    A(220, 'Design & Project Management Fees', 'revenue', { taxRateId: 'ppn11' }),
    A(260, 'Other Revenue', 'revenue'),
    A(270, 'Interest Income', 'other_income'),
    A(300, 'Materials', 'direct_cost'),
    A(310, 'Subcontractors', 'direct_cost'),
    A(320, 'Site Labour (Tukang)', 'direct_cost'),
    A(330, 'Plant & Equipment Hire', 'direct_cost'),
    A(340, 'Permits & Approvals (PBG)', 'direct_cost'),
    A(350, 'Transport & Freight', 'direct_cost'),
    A(360, 'Site Costs & Utilities', 'direct_cost'),
    A(400, 'Advertising & Marketing', 'expense'),
    A(404, 'Bank Fees', 'expense'),
    A(408, 'Accounting & Consulting', 'expense'),
    A(412, 'Legal Fees', 'expense'),
    A(416, 'Insurance', 'expense'),
    A(420, 'Office Expenses', 'expense'),
    A(424, 'Rent', 'expense'),
    A(428, 'Motor Vehicle & Fuel', 'expense'),
    A(432, 'Travel', 'expense'),
    A(436, 'Telephone & Internet', 'expense'),
    A(440, 'Staff Wages & Salaries', 'expense'),
    A(444, 'BPJS Contributions', 'expense'),
    A(448, 'Repairs & Maintenance', 'expense'),
    A(452, 'Tools & Small Equipment', 'expense'),
    A(456, 'General Expenses', 'expense'),
    A(460, 'Depreciation', 'expense'),
    A(470, 'Final Tax (PPh) Expense', 'expense'),
    A(615, 'Retentions Receivable', 'current_asset'),
    A(630, 'Materials on Hand', 'current_asset'),
    A(710, 'Plant & Equipment', 'fixed_asset'),
    A(711, 'Accumulated Depreciation — Plant', 'fixed_asset'),
    A(720, 'Motor Vehicles', 'fixed_asset'),
    A(825, 'PPh Payable', 'current_liability'),
    A(830, 'Wages Payable', 'current_liability'),
    A(835, 'Client Deposits Received', 'current_liability'),
    A(840, 'Retentions Payable', 'current_liability'),
    A(900, 'Loans', 'liability'),
  ], [
    { id: 'none', name: 'No tax', rate: 0 },
    { id: 'ppn11', name: 'PPN 11%', rate: 11 },
    { id: 'ppn12', name: 'PPN 12% (luxury goods)', rate: 12 },
    { id: 'exempt', name: 'Exempt / not subject to PPN', rate: 0 },
  ], {
    turnoverTaxes: [
      { id: 'pphcon', name: 'PPh Final — construction services', rate: 2.65, accountIds: ['a200', 'a210'], note: 'PP 9/2022: 1.75% / 2.65% / 4% depending on contractor certification. Confirm your rate.' },
      { id: 'pphcons', name: 'PPh Final — construction consulting', rate: 3.5, accountIds: ['a220'], note: '3.5% with certification, 6% without.' },
    ],
    taxObligations: [
      { id: 'pphdep', name: 'Deposit PPh (final & withholding)', frequency: 'monthly', dueDay: 15, notes: 'Pay via e-Billing by the 15th of the following month.' },
      { id: 'sptpph', name: 'SPT Masa PPh (monthly return)', frequency: 'monthly', dueDay: 20, notes: 'File via DJP Online / Coretax.' },
      { id: 'sptppn', name: 'SPT Masa PPN (monthly VAT return)', frequency: 'monthly', dueDay: 'last', notes: 'Only if registered as PKP.' },
      { id: 'spttah', name: 'SPT Tahunan Badan (annual company return)', frequency: 'annual', dueMonth: 4, dueDay: 30, notes: 'Due 30 April for the previous year.' },
    ],
  });

  if (dash === 'villa') return base('villa', { baseCurrency: 'IDR', invoicePrefix: 'SSV-', paymentTermsDays: 7 }, [
    A(200, 'Accommodation Income', 'revenue', { taxRateId: 'pb1' }),
    A(205, 'Cleaning Fee Income', 'revenue', { taxRateId: 'pb1' }),
    A(210, 'Extra Services (tours, transfers, F&B)', 'revenue'),
    A(260, 'Other Income', 'revenue'),
    A(270, 'Interest Income', 'other_income'),
    A(300, 'Channel Commissions (Airbnb, Booking.com)', 'direct_cost'),
    A(305, 'Payment Processing Fees', 'direct_cost'),
    A(310, 'Cleaning & Laundry', 'direct_cost'),
    A(315, 'Guest Amenities & Supplies', 'direct_cost'),
    A(320, 'Food & Beverage Costs', 'direct_cost'),
    A(400, 'Marketing & Photography', 'expense'),
    A(404, 'Bank Fees', 'expense'),
    A(408, 'Accounting', 'expense'),
    A(412, 'Property Management Fees', 'expense'),
    A(416, 'Insurance', 'expense'),
    A(420, 'Electricity (PLN)', 'expense'),
    A(424, 'Water', 'expense'),
    A(428, 'Internet & TV', 'expense'),
    A(432, 'Pool & Garden Maintenance', 'expense'),
    A(436, 'Repairs & Maintenance', 'expense'),
    A(440, 'Staff Wages', 'expense'),
    A(444, 'BPJS Contributions', 'expense'),
    A(448, 'Security', 'expense'),
    A(452, 'Banjar & Community Levies', 'expense'),
    A(456, 'Land & Building Tax (PBB)', 'expense'),
    A(460, 'Depreciation', 'expense'),
    A(465, 'Furniture & Linen Replacement', 'expense'),
    A(470, 'General Expenses', 'expense'),
    A(475, 'Final Tax (PPh) Expense', 'expense'),
    A(710, 'Villa Building', 'fixed_asset'),
    A(711, 'Accumulated Depreciation — Building', 'fixed_asset'),
    A(720, 'Furniture, Fittings & Equipment', 'fixed_asset'),
    A(730, 'Leasehold Land', 'fixed_asset'),
    A(835, 'Guest Deposits Received', 'current_liability'),
    A(900, 'Loans', 'liability'),
  ], [
    { id: 'none', name: 'No tax', rate: 0 },
    { id: 'pb1', name: 'PB1 / PBJT hotel tax 10%', rate: 10 },
    { id: 'ppn11', name: 'PPN 11%', rate: 11 },
  ], {
    units: [{ id: 'u1', name: 'Serangan Sands Villa', nightlyRate: 0 }],
    turnoverTaxes: [
      { id: 'pphumkm', name: 'PPh Final 0.5% (UMKM, gross turnover)', rate: 0.5, accountIds: [], note: 'PP 55/2022 for turnover under IDR 4.8bn. Confirm with your tax consultant.' },
    ],
    taxObligations: [
      { id: 'pb1', name: 'PB1 / PBJT hotel tax return & payment', frequency: 'monthly', dueDay: 15, notes: 'Lombok Tengah Bapenda. Check your regency\'s exact due date.' },
      { id: 'pphdep', name: 'Deposit PPh Final 0.5%', frequency: 'monthly', dueDay: 15, notes: 'Pay via e-Billing by the 15th of the following month.' },
      { id: 'spttah', name: 'SPT Tahunan (annual return)', frequency: 'annual', dueMonth: 4, dueDay: 30, notes: '31 March for individuals, 30 April for companies.' },
    ],
  });

  return base('family', { baseCurrency: 'NZD', invoicePrefix: 'BF-', fyStartMonth: 4, nzSetup: 1, fxRates: { IDR: 0.000105, USD: 1.7, AUD: 1.1, EUR: 1.85, GBP: 2.15, SGD: 1.3 } }, FAMILY_ACCOUNTS, [
    { id: 'none', name: 'No tax', rate: 0 },
    { id: 'gst15', name: 'GST 15% (NZ)', rate: 15 },
  ], {
    taxObligations: [
      { id: 'ir3', name: 'NZ IR3 returns — Mark & Elizabeth', frequency: 'annual', dueMonth: 7, dueDay: 7, notes: 'Due 7 July for the year to 31 March, or 31 March the following year if your accountant is your tax agent.' },
      { id: 'ir6', name: 'NZ IR6 return — Berryman Family Trust', frequency: 'annual', dueMonth: 7, dueDay: 7, notes: 'Includes trust financial statements and settlor / beneficiary / distribution disclosures. Same due dates as the IR3.' },
      { id: 'sptind', name: 'Indonesian SPT Tahunan (if tax resident)', frequency: 'annual', dueMonth: 3, dueDay: 31, notes: 'Individual annual return, due 31 March.' },
    ],
    entities: FAMILY_ENTITIES,
    jointSplit: { mark: 50, liz: 50 },
    yearEnd: {},
    files: [],
    tracker: null,
    statementLog: {},
    budgets: [
      { accountId: 'a400', monthly: 0 }, { accountId: 'a404', monthly: 0 }, { accountId: 'a408', monthly: 0 },
      { accountId: 'a412', monthly: 0 }, { accountId: 'a428', monthly: 0 }, { accountId: 'a436', monthly: 0 },
      { accountId: 'a444', monthly: 0 },
    ],
  });
}

// Upgrade older saved files to the current shape without losing data.
export function migrate(data, dash) {
  const fresh = presetFor(dash);
  if (!data || typeof data !== 'object' || !data.settings) return fresh;
  const needNz = dash === 'family' && !data.settings.nzSetup;
  for (const k of Object.keys(fresh)) if (data[k] === undefined) data[k] = fresh[k];
  data.settings = { ...fresh.settings, ...data.settings };
  for (const a of fresh.accounts) if (a.system && !data.accounts.some(x => x.system === a.system)) data.accounts.push(a);
  if (needNz) {
    // One-off upgrade: NZ tax year, IRD categories, trust accounts and the IR6 reminder
    data.settings.nzSetup = 1;
    if (!data.bankTx?.length && !data.journals?.length) data.settings.fyStartMonth = 4;
    for (const a of fresh.accounts) {
      const ex = data.accounts.find(x => x.id === a.id);
      if (ex) { if (ex.ird === undefined && a.ird && ex.type === a.type) ex.ird = a.ird; }
      else if (!data.accounts.some(x => x.code === a.code)) data.accounts.push(a);
    }
    data.accounts.sort((a, b) => a.code.localeCompare(b.code));
    for (const o of fresh.taxObligations) {
      const ex = data.taxObligations.find(x => x.id === o.id);
      if (!ex) data.taxObligations.push(o); else if (o.id === 'ir3') Object.assign(ex, { name: o.name, notes: o.notes });
    }
  }
  if (dash === 'family' && !data.accounts.some(a => a.id === 'a815')) {
    const a = fresh.accounts.find(x => x.id === 'a815');
    if (a && !data.accounts.some(x => x.code === a.code)) { data.accounts.push(a); data.accounts.sort((x, y) => x.code.localeCompare(y.code)); }
  }
  return data;
}
