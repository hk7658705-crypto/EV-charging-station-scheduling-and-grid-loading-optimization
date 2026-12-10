/**
 * Static Domain Data for the EV Charging Station Scheduling Virtual Lab:
 * - 24-hour Base Grid Load Profiles (Residential, Commercial, Industrial)
 * - Default Tariff Configurations
 * - Pretest (10 Conceptual MCQs)
 * - Posttest (10 Advanced & Numerical MCQs)
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});

  const BASE_LOAD_PROFILES = {
    residential: {
      label: 'Residential Feeder (Evening Peak)',
      description: 'Low overnight load, moderate morning peak (08:00), strong evening domestic peak (18:00–22:00).',
      // Hours 00:00 to 23:00 (kW)
      hourly: [
        32, 28, 25, 24, 25, 30,
        42, 58, 65, 56, 48, 45,
        46, 44, 42, 46, 54, 72,
        88, 95, 92, 82, 62, 44
      ]
    },
    commercial: {
      label: 'Commercial / Office Complex (Daytime Peak)',
      description: 'Low night load, steep rise from 08:00, sustained daytime HVAC & office peak (10:00–17:00).',
      hourly: [
        22, 20, 19, 19, 20, 24,
        35, 55, 78, 92, 98, 102,
        96, 99, 100, 95, 86, 68,
        52, 42, 34, 28, 25, 23
      ]
    },
    industrial: {
      label: 'Industrial / Logistics Hub (Two-Shift Load)',
      description: 'High baseline during morning and afternoon shifts with moderate drop after 22:00.',
      hourly: [
        45, 44, 42, 42, 44, 52,
        74, 92, 105, 110, 112, 108,
        98, 106, 110, 108, 102, 94,
        86, 78, 68, 58, 50, 47
      ]
    },
    custom: {
      label: 'Custom 24-Hour Load Profile',
      description: 'User-editable 24-hour feeder base load profile (kW).',
      hourly: [
        35, 30, 28, 26, 28, 34,
        45, 60, 68, 62, 55, 52,
        50, 50, 48, 52, 60, 75,
        85, 90, 86, 76, 58, 42
      ]
    }
  };

  const PRETEST_QUESTIONS = [
    {
      id: 'pre1',
      question: 'Which EV charging standard typically delivers 3.3 kW to 7.2 kW single-phase AC power for home or workplace charging?',
      options: [
        'DC Ultra-Fast Charging',
        'AC Level 2 (or Bharat AC-001 / Type-2 AC)',
        'Pantograph Megawatt Charging',
        'High-Voltage DC Bus (800 V)'
      ],
      correctIndex: 1,
      explanation: 'AC Level 2 (typically 230 V single-phase at 16 A–32 A in India, delivering 3.3 kW to 7.2 kW, or 3-phase up to 22 kW) is standard for residential and workplace EV charging.'
    },
    {
      id: 'pre2',
      question: 'What does State of Charge (SOC) represent for an EV battery?',
      options: [
        'Maximum power rating of the onboard charger in kW',
        'Ratio of currently available stored energy to total usable battery capacity (%)',
        'Total distance driven since manufacture',
        'Grid voltage drop across the charging cable'
      ],
      correctIndex: 1,
      explanation: 'SOC expresses the remaining stored energy in the battery as a percentage of its total usable capacity (0% = empty, 100% = full).'
    },
    {
      id: 'pre3',
      question: 'In power system analysis, how is the Load Factor (LF) of a feeder or charging station defined?',
      options: [
        'Peak Load / Average Load',
        'Average Load / Peak Load',
        '(Peak Load − Base Load) / Peak Load',
        'Total Energy / Transformer Rating'
      ],
      correctIndex: 1,
      explanation: 'Load Factor = Average Load / Peak Load (ranging from 0 to 1). A higher load factor closer to 1 indicates a flatter, better-utilized grid load curve.'
    },
    {
      id: 'pre4',
      question: 'Why does uncontrolled EV charging in a residential area cause severe grid stress?',
      options: [
        'EVs only charge during midnight off-peak hours',
        'EVs act as synchronous generators feeding power back uncontrollably',
        'Most commuters plug in simultaneously during the evening peak (17:00–22:00), coinciding with domestic peak demand',
        'EV batteries reduce the power factor to zero'
      ],
      correctIndex: 2,
      explanation: 'Uncontrolled charging creates "peak-on-peak" demand when commuters arrive home during evening peak hours, causing transformer overloading, voltage sags, and higher I²R losses.'
    },
    {
      id: 'pre5',
      question: 'What is "Valley Filling" in smart EV charging?',
      options: [
        'Discharging EV batteries during midnight hours',
        'Shifting EV charging demand into low-load (off-peak) periods of the daily load curve',
        'Increasing transformer tap voltage during peak demand',
        'Charging only one EV per day regardless of port count'
      ],
      correctIndex: 1,
      explanation: 'Valley filling schedules flexible EV loads during off-peak "valleys" (such as 00:00–06:00), raising average utilization without increasing peak demand.'
    },
    {
      id: 'pre6',
      question: 'How does a Time-of-Use (ToU) electricity tariff incentivize EV owners and station operators?',
      options: [
        'By charging a constant flat rate 24 hours a day',
        'By offering lower Rs/kWh rates during off-peak hours and higher rates during peak hours',
        'By disconnecting chargers automatically at 50% SOC',
        'By eliminating transformer losses'
      ],
      correctIndex: 1,
      explanation: 'ToU tariffs vary electricity prices by time of day, encouraging users and smart controllers to shift charging to cheaper off-peak intervals.'
    },
    {
      id: 'pre7',
      question: 'Which component in an EV charging station measures energy consumption and communicates with the central controller for billing and load management?',
      options: [
        'Distribution Transformer',
        'Lightning Arrester',
        'Smart Energy Meter & Charge Point Controller (OCPP)',
        'Mechanical Float Switch'
      ],
      correctIndex: 2,
      explanation: 'The Smart Energy Meter tracks kWh/kW telemetry while the Charge Point Controller (often using OCPP) regulates charging currents and billing.'
    },
    {
      id: 'pre8',
      question: 'In a First-Come-First-Served (FCFS) station controller with limited ports, what happens when a new EV arrives while all chargers are occupied?',
      options: [
        'It immediately disconnects an existing EV',
        'It waits in a queue until a port and transformer headroom become available',
        'It doubles the charger power rating',
        'It bypasses the distribution transformer'
      ],
      correctIndex: 1,
      explanation: 'FCFS queues arriving vehicles in strict arrival order and starts charging each EV only when a port and capacity headroom open up.'
    },
    {
      id: 'pre9',
      question: 'What is the primary distinction between AC charging and DC Fast Charging?',
      options: [
        'AC charging bypasses the vehicle battery',
        'In AC charging, AC-to-DC conversion happens inside the EV onboard charger; in DC fast charging, conversion occurs in the external charger',
        'DC fast charging uses 50 Hz alternating current directly into the cells',
        'AC charging is always faster than DC fast charging'
      ],
      correctIndex: 1,
      explanation: 'EV batteries store DC energy. AC chargers rely on the vehicle’s smaller onboard converter (3.3–22 kW), whereas DC fast chargers house high-power rectifiers externally (50–350 kW).'
    },
    {
      id: 'pre10',
      question: 'If a charging station ignores the distribution transformer rating (kVA/kW) during peak demand, what is the most immediate consequence?',
      options: [
        'Improved voltage regulation',
        'Transformer overloading, winding overheating, and accelerated insulation aging',
        'Higher battery efficiency',
        'Zero electricity cost'
      ],
      correctIndex: 1,
      explanation: 'Exceeding transformer capacity causes excessive current, copper losses (I²R), thermal stress, reduced transformer life, and potential breaker tripping.'
    }
  ];

  const POSTTEST_QUESTIONS = [
    {
      id: 'post1',
      question: 'An EV has a 50 kWh battery at 20% initial SOC and must reach 80% SOC. If charger efficiency is 90% (η = 0.90), how much energy must be drawn from the grid?',
      options: [
        '27.00 kWh',
        '30.00 kWh',
        '33.33 kWh',
        '40.00 kWh'
      ],
      correctIndex: 2,
      explanation: 'Battery energy needed = (0.80 − 0.20) × 50 = 30 kWh. Accounting for 90% charging efficiency, Grid Energy = 30 / 0.90 = 33.33 kWh.'
    },
    {
      id: 'post2',
      question: 'Using a 7.2 kW charger with 90% efficiency on a 40 kWh battery starting at 25% SOC, what is the new SOC after one 15-minute slot (Δt = 0.25 h)?',
      options: [
        '27.05%',
        '29.05%',
        '31.50%',
        '34.00%'
      ],
      correctIndex: 1,
      explanation: 'ΔSOC = (η × P × Δt / E_cap) × 100 = (0.90 × 7.2 × 0.25 / 40) × 100 = (1.62 / 40) × 100 = 4.05%. New SOC = 25% + 4.05% = 29.05%.'
    },
    {
      id: 'post3',
      question: 'Uncontrolled charging produces a station peak load of 160 kW, while smart valley-filling reduces the peak load to 112 kW. What is the Peak Reduction (%)?',
      options: [
        '25.0%',
        '30.0%',
        '35.0%',
        '42.8%'
      ],
      correctIndex: 1,
      explanation: 'Peak Reduction % = ((160 − 112) / 160) × 100 = (48 / 160) × 100 = 30.0%.'
    },
    {
      id: 'post4',
      question: 'Over 24 hours, a feeder delivers 1,800 kWh total energy with a peak load of 125 kW. What is the Load Factor?',
      options: [
        '0.50',
        '0.60',
        '0.72',
        '0.85'
      ],
      correctIndex: 1,
      explanation: 'Average Load = 1,800 kWh / 24 h = 75 kW. Load Factor = Average Load / Peak Load = 75 / 125 = 0.60.'
    },
    {
      id: 'post5',
      question: 'A 150 kW transformer serves a commercial base load of 96 kW at 14:00. How many 7.2 kW chargers can operate simultaneously at full rated power without overloading the transformer?',
      options: [
        '6 chargers',
        '7 chargers',
        '8 chargers',
        '9 chargers'
      ],
      correctIndex: 1,
      explanation: 'Available headroom = 150 − 96 = 54 kW. Maximum full-power chargers = floor(54 / 7.2) = floor(7.5) = 7 chargers (7 × 7.2 = 50.4 kW <= 54 kW).'
    },
    {
      id: 'post6',
      question: 'Why can pure Time-of-Use (ToU) charging without peak-shaving still create a secondary "rebound peak" on the distribution grid?',
      options: [
        'Because ToU tariffs eliminate off-peak hours',
        'Because all flexible EVs synchronize and start charging simultaneously at the exact start of the lowest-price off-peak window',
        'Because EV batteries discharge back into the grid at midnight',
        'Because ToU ignores departure deadlines'
      ],
      correctIndex: 1,
      explanation: 'When many EVs simultaneously trigger charging at the exact start of the cheap off-peak period (e.g., 22:00 or 00:00), their synchronized demand can create a sharp rebound spike up to the transformer/port limit.'
    },
    {
      id: 'post7',
      question: 'An EV needs 24 kWh from the grid. Under a ToU tariff (Peak = Rs 12/kWh, Normal = Rs 7.5/kWh, Off-Peak = Rs 4.5/kWh), how much cost is saved by shifting all 24 kWh from Peak hours to Off-Peak hours?',
      options: [
        'Rs 108',
        'Rs 144',
        'Rs 180',
        'Rs 216'
      ],
      correctIndex: 2,
      explanation: 'Peak cost = 24 × 12 = Rs 288. Off-Peak cost = 24 × 4.5 = Rs 108. Savings = 288 − 108 = Rs 180.'
    },
    {
      id: 'post8',
      question: 'In convex valley-filling optimization (minimizing Σ (BaseLoad[t] + EVLoad[t])²), what is the key theoretical property of the optimal schedule when charging power can be modulated continuously?',
      options: [
        'Every EV charges only at 0 kW or full rated power',
        'Total load (Base + EV) is equalized up to a flat "water level" across off-peak slots whenever constraints allow',
        'Peak load increases linearly with the number of EVs',
        'Only the first EV gets charged'
      ],
      correctIndex: 1,
      explanation: 'Minimizing the sum of squares produces a water-filling solution that flattens the aggregate load curve up to a uniform level across valleys, simultaneously minimizing peak demand and I²R losses.'
    },
    {
      id: 'post9',
      question: 'When scheduling EVs with limited charger ports, why is "Least-Slack-First" (or Earliest-Deadline-First) ordering effective before optimizing?',
      options: [
        'It prioritizes vehicles with the tightest departure constraints so fewer EVs miss their target SOC',
        'It always charges the largest battery first regardless of departure time',
        'It maximizes waiting time for all EVs',
        'It disables charger power limits'
      ],
      correctIndex: 0,
      explanation: 'Vehicles with little slack (short stay relative to required energy) have fewer scheduling options; allocating them early ensures higher completion rates while flexible EVs fill remaining valleys.'
    },
    {
      id: 'post10',
      question: 'An EV arrives at 18:00 and must depart at 20:00 (2 hours) needing 18 kWh from the grid on a 7.2 kW charger. What happens regardless of which scheduling algorithm is chosen?',
      options: [
        'Optimized charging delivers 18 kWh by increasing charger power to 9 kW',
        'The EV can receive at most 14.4 kWh (7.2 kW × 2 h), making full target SOC physically infeasible within the stay window',
        'ToU charging delays departure to 22:00 automatically',
        'Efficiency increases above 100%'
      ],
      correctIndex: 1,
      explanation: 'Maximum deliverable grid energy in 2 hours on a 7.2 kW charger is 7.2 × 2 = 14.4 kWh < 18 kWh. No scheduling algorithm can violate physical charger ratings or user departure deadlines.'
    }
  ];

  EVLab.data = {
    BASE_LOAD_PROFILES,
    PRETEST_QUESTIONS,
    POSTTEST_QUESTIONS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EVLab.data;
  }
})(typeof window !== 'undefined' ? window : globalThis);
