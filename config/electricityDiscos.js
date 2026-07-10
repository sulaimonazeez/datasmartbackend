// config/electricityDiscos.js
//
// Static disco list from Inlomax's pricing page (https://inlomax.com/pricing).
// These serviceIDs rarely change — if Inlomax adds a new disco or renumbers
// one, update this array. No DB round-trip needed for a list this small.

export const ELECTRICITY_DISCOS = [
  { code: "IKEDC",  name: "Ikeja Electricity",        serviceID: 1  },
  { code: "EKEDC",  name: "Eko Electricity",          serviceID: 2  },
  { code: "KEDCO",  name: "Kano Electricity",         serviceID: 3  },
  { code: "PHED",   name: "Port Harcourt Electricity",serviceID: 4  },
  { code: "JED",    name: "Jos Electricity",          serviceID: 5  },
  { code: "IBEDC",  name: "Ibadan Electricity",       serviceID: 6  },
  { code: "KAEDCO", name: "Kaduna Electricity",       serviceID: 7  },
  { code: "AEDC",   name: "Abuja Electricity",        serviceID: 8  },
  { code: "EEDC",   name: "Enugu Electricity",        serviceID: 9  },
  { code: "BEDC",   name: "Benin Electricity",        serviceID: 10 },
  { code: "YEDC",   name: "Yola Electricity",         serviceID: 11 },
  { code: "APLEMD", name: "Aba Power Electricity",    serviceID: 12 },
];

export const getDiscoByCode = (code) =>
  ELECTRICITY_DISCOS.find((d) => d.code === String(code || "").toUpperCase());