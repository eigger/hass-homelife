// J2000 bright stars: [id, raHours, decDeg, magnitude, hexColor]
export const STARS = [
  // Ursa Major (Big Dipper)
  ["uma_dubhe", 11.062, 61.751, 1.79, "#ffe4b5"],
  ["uma_merak", 11.031, 56.382, 2.37, "#eef4ff"],
  ["uma_phecda", 11.897, 53.695, 2.44, "#eef4ff"],
  ["uma_megrez", 12.257, 57.033, 3.31, "#eef4ff"],
  ["uma_alioth", 12.9, 55.96, 1.77, "#eef4ff"],
  ["uma_mizar", 13.399, 54.925, 2.27, "#eef4ff"],
  ["uma_alkaid", 13.792, 49.313, 1.86, "#d4e6ff"],

  // Ursa Minor (Little Dipper + Polaris)
  ["umi_polaris", 2.53, 89.264, 1.98, "#fff2cf"],
  ["umi_yildun", 17.537, 86.586, 4.35, "#eef4ff"],
  ["umi_eps", 16.766, 82.037, 4.23, "#ffe8bf"],
  ["umi_zeta", 15.734, 77.794, 4.32, "#eef4ff"],
  ["umi_eta", 16.292, 75.755, 4.95, "#eef4ff"],
  ["umi_pherkad", 15.345, 71.834, 3.05, "#eef4ff"],
  ["umi_kochab", 14.845, 74.156, 2.08, "#ffcf96"],

  // Cassiopeia
  ["cas_caph", 0.153, 59.15, 2.27, "#fff4d9"],
  ["cas_schedar", 0.675, 56.537, 2.23, "#ffd49e"],
  ["cas_gamma", 0.945, 60.717, 2.47, "#cfe4ff"],
  ["cas_ruchbah", 1.43, 60.235, 2.68, "#eef4ff"],
  ["cas_segin", 1.907, 63.67, 3.37, "#d4e6ff"],

  // Orion
  ["ori_betelgeuse", 5.919, 7.407, 0.5, "#ffb885"],
  ["ori_bellatrix", 5.419, 6.35, 1.64, "#cfe4ff"],
  ["ori_mintaka", 5.533, -0.299, 2.23, "#cfe4ff"],
  ["ori_alnilam", 5.603, -1.202, 1.69, "#cfe4ff"],
  ["ori_alnitak", 5.679, -1.943, 1.77, "#cfe4ff"],
  ["ori_saiph", 5.796, -9.67, 2.06, "#cfe4ff"],
  ["ori_rigel", 5.242, -8.202, 0.13, "#d6e9ff"],
  ["ori_meissa", 5.585, 9.934, 3.33, "#cfe4ff"],

  // Canis Major
  ["cma_sirius", 6.752, -16.716, -1.46, "#eaf4ff"],
  ["cma_mirzam", 6.378, -17.956, 1.98, "#cfe4ff"],
  ["cma_muliphein", 7.063, -15.633, 4.12, "#cfe4ff"],
  ["cma_wezen", 7.14, -26.393, 1.84, "#fff2cf"],
  ["cma_adhara", 6.977, -28.972, 1.5, "#cfe4ff"],
  ["cma_aludra", 7.402, -29.303, 2.45, "#cfe4ff"],

  // Taurus
  ["tau_aldebaran", 4.599, 16.509, 0.85, "#ffc288"],
  ["tau_theta2", 4.478, 15.871, 3.4, "#eef4ff"],
  ["tau_gamma", 4.33, 15.628, 3.65, "#ffe4b5"],
  ["tau_delta", 4.382, 17.543, 3.76, "#ffe4b5"],
  ["tau_eps", 4.477, 19.18, 3.53, "#ffe4b5"],
  ["tau_elnath", 5.438, 28.608, 1.65, "#d4e6ff"],
  ["tau_tianguan", 5.627, 21.143, 3.0, "#d4e6ff"],

  // Gemini
  ["gem_castor", 7.577, 31.888, 1.58, "#eef4ff"],
  ["gem_pollux", 7.755, 28.026, 1.14, "#ffd8a6"],
  ["gem_alhena", 6.629, 16.399, 1.93, "#eef4ff"],
  ["gem_wasat", 7.335, 21.982, 3.53, "#fff4d9"],
  ["gem_mebsuta", 6.732, 25.131, 2.98, "#ffe4b5"],
  ["gem_tejat", 6.383, 22.514, 2.88, "#ffb885"],

  // Leo
  ["leo_regulus", 10.139, 11.967, 1.35, "#d8eaff"],
  ["leo_eta", 10.122, 16.763, 3.52, "#eef4ff"],
  ["leo_algieba", 10.333, 19.842, 2.08, "#ffd49e"],
  ["leo_adhafera", 10.278, 23.417, 3.44, "#fff4d9"],
  ["leo_rasalas", 9.879, 26.007, 3.88, "#ffd49e"],
  ["leo_zosma", 11.235, 20.524, 2.56, "#eef4ff"],
  ["leo_chertan", 11.237, 15.43, 3.33, "#eef4ff"],
  ["leo_denebola", 11.818, 14.572, 2.14, "#eef4ff"],

  // Cygnus
  ["cyg_deneb", 20.69, 45.28, 1.25, "#eaf4ff"],
  ["cyg_sadr", 20.37, 40.257, 2.2, "#fff2cf"],
  ["cyg_albireo", 19.512, 27.96, 3.08, "#ffe4b5"],
  ["cyg_gienah", 20.77, 33.97, 2.46, "#ffd8a6"],
  ["cyg_fawaris", 19.75, 45.131, 2.87, "#eef4ff"],

  // Lyra
  ["lyr_vega", 18.616, 38.784, 0.03, "#d8eaff"],
  ["lyr_eps", 18.739, 39.613, 4.67, "#eef4ff"],
  ["lyr_zeta", 18.746, 37.605, 4.36, "#eef4ff"],
  ["lyr_sheliak", 18.835, 33.363, 3.45, "#d8eaff"],
  ["lyr_sulafat", 18.982, 32.69, 3.24, "#d8eaff"],

  // Aquila
  ["aql_altair", 19.846, 8.868, 0.77, "#eef4ff"],
  ["aql_tarazed", 19.771, 10.613, 2.72, "#ffc890"],
  ["aql_alshain", 19.922, 6.407, 3.71, "#ffe4b5"],
  ["aql_theta", 20.188, -0.821, 3.23, "#d8eaff"],
  ["aql_zeta", 19.09, 13.863, 2.99, "#eef4ff"],
  ["aql_delta", 19.425, 3.115, 3.36, "#fff4d9"],

  // Scorpius
  ["sco_graffias", 16.091, -19.805, 2.62, "#cfe4ff"],
  ["sco_dschubba", 16.006, -22.622, 2.32, "#cfe4ff"],
  ["sco_pi", 15.981, -26.114, 2.89, "#cfe4ff"],
  ["sco_antares", 16.49, -26.432, 0.96, "#ffb080"],
  ["sco_tau", 16.598, -28.216, 2.82, "#cfe4ff"],
  ["sco_eps", 16.836, -34.293, 2.29, "#ffd098"],
  ["sco_sargas", 17.622, -42.998, 1.87, "#fff2cf"],
  ["sco_shaula", 17.56, -37.104, 1.63, "#cfe4ff"],

  // Pegasus
  ["peg_markab", 23.079, 15.205, 2.49, "#d8eaff"],
  ["peg_scheat", 23.063, 28.083, 2.42, "#ffbe8c"],
  ["peg_algenib", 0.22, 15.184, 2.83, "#cfe4ff"],
  ["and_alpheratz", 0.14, 29.09, 2.06, "#d8eaff"],
  ["peg_enif", 21.736, 9.875, 2.38, "#ffc890"],

  // Auriga
  ["aur_capella", 5.278, 45.998, 0.08, "#fff0c4"],
  ["aur_menkalinan", 5.992, 44.947, 1.9, "#eef4ff"],
  ["aur_mahasim", 5.995, 37.213, 2.62, "#eef4ff"],
  ["aur_hassaleh", 4.95, 33.166, 2.69, "#ffd098"],

  // Crux (Southern Cross)
  ["cru_acrux", 12.443, -63.099, 0.77, "#cfe4ff"],
  ["cru_mimosa", 12.795, -59.689, 1.25, "#cfe4ff"],
  ["cru_gacrux", 12.519, -57.113, 1.63, "#ffb888"],
  ["cru_imai", 12.252, -58.749, 2.8, "#cfe4ff"],

  // Extra bright sky stars
  ["cmi_procyon", 7.655, 5.225, 0.34, "#fff6df"],
  ["boo_arcturus", 14.261, 19.182, -0.05, "#ffc288"],
  ["vir_spica", 13.42, -11.161, 0.97, "#cfe4ff"],
  ["psa_fomalhaut", 22.961, -29.622, 1.16, "#eef4ff"],
  ["car_canopus", 6.399, -52.696, -0.74, "#fff6e5"],
  ["eri_achernar", 1.629, -57.237, 0.46, "#d4e6ff"],
  ["cen_rigil", 14.66, -60.834, -0.01, "#fff2cf"],
  ["cen_hadar", 14.064, -60.373, 0.61, "#cfe4ff"],
  ["per_mirfak", 3.405, 49.861, 1.79, "#fff4d9"],
  ["per_algol", 3.136, 40.956, 2.12, "#d8eaff"],
  ["and_mirach", 1.162, 35.621, 2.05, "#ffbe8c"],
  ["and_almach", 2.065, 42.33, 2.1, "#ffd098"],
  ["ari_hamal", 2.12, 23.462, 2.0, "#ffd098"],
  ["cet_denebkaitos", 0.726, -17.987, 2.04, "#ffd8a6"],
  ["cet_menkar", 3.038, 4.09, 2.54, "#ffbe8c"],
  ["oph_rasalhague", 17.582, 12.56, 2.08, "#eef4ff"],
  ["sgr_kausaust", 18.403, -34.385, 1.85, "#d8eaff"],
  ["sgr_nunki", 18.921, -26.297, 2.05, "#cfe4ff"],
  ["gru_alnair", 22.137, -46.961, 1.74, "#d4e6ff"],
  ["pav_peacock", 20.427, -56.735, 1.94, "#cfe4ff"],
  ["tra_atria", 16.811, -69.028, 1.91, "#ffd098"],
  ["car_miaplacidus", 9.22, -69.717, 1.67, "#eef4ff"],
  ["vel_suhail", 9.133, -43.433, 2.23, "#ffc890"],
  ["pup_naos", 8.06, -40.003, 2.21, "#cfe4ff"],
  ["hya_alphard", 9.46, -8.659, 1.98, "#ffc890"],
  ["crb_alphecca", 15.578, 26.715, 2.22, "#eef4ff"],
  ["her_kornephoros", 16.504, 21.49, 2.78, "#ffe4b5"],
  ["dra_eltanin", 17.943, 51.489, 2.24, "#ffc288"],
  ["cep_alderamin", 21.31, 62.586, 2.45, "#eef4ff"],
  ["tau_alcyone", 3.791, 24.105, 2.87, "#d4e6ff"],
];

export const CONSTELLATION_LINES = [
  // Ursa Major
  ["uma_dubhe", "uma_merak"],
  ["uma_merak", "uma_phecda"],
  ["uma_phecda", "uma_megrez"],
  ["uma_megrez", "uma_dubhe"],
  ["uma_megrez", "uma_alioth"],
  ["uma_alioth", "uma_mizar"],
  ["uma_mizar", "uma_alkaid"],

  // Ursa Minor
  ["umi_polaris", "umi_yildun"],
  ["umi_yildun", "umi_eps"],
  ["umi_eps", "umi_zeta"],
  ["umi_zeta", "umi_kochab"],
  ["umi_kochab", "umi_pherkad"],
  ["umi_pherkad", "umi_eta"],
  ["umi_eta", "umi_zeta"],

  // Cassiopeia
  ["cas_caph", "cas_schedar"],
  ["cas_schedar", "cas_gamma"],
  ["cas_gamma", "cas_ruchbah"],
  ["cas_ruchbah", "cas_segin"],

  // Orion
  ["ori_meissa", "ori_betelgeuse"],
  ["ori_meissa", "ori_bellatrix"],
  ["ori_betelgeuse", "ori_bellatrix"],
  ["ori_betelgeuse", "ori_alnitak"],
  ["ori_bellatrix", "ori_mintaka"],
  ["ori_mintaka", "ori_alnilam"],
  ["ori_alnilam", "ori_alnitak"],
  ["ori_mintaka", "ori_rigel"],
  ["ori_alnitak", "ori_saiph"],
  ["ori_rigel", "ori_saiph"],

  // Canis Major
  ["cma_sirius", "cma_mirzam"],
  ["cma_sirius", "cma_muliphein"],
  ["cma_sirius", "cma_wezen"],
  ["cma_wezen", "cma_adhara"],
  ["cma_wezen", "cma_aludra"],
  ["cma_adhara", "cma_aludra"],

  // Taurus
  ["tau_aldebaran", "tau_theta2"],
  ["tau_theta2", "tau_gamma"],
  ["tau_gamma", "tau_delta"],
  ["tau_delta", "tau_eps"],
  ["tau_eps", "tau_elnath"],
  ["tau_aldebaran", "tau_tianguan"],

  // Gemini
  ["gem_castor", "gem_pollux"],
  ["gem_castor", "gem_mebsuta"],
  ["gem_mebsuta", "gem_tejat"],
  ["gem_pollux", "gem_wasat"],
  ["gem_wasat", "gem_alhena"],

  // Leo
  ["leo_regulus", "leo_eta"],
  ["leo_eta", "leo_algieba"],
  ["leo_algieba", "leo_adhafera"],
  ["leo_adhafera", "leo_rasalas"],
  ["leo_algieba", "leo_zosma"],
  ["leo_zosma", "leo_denebola"],
  ["leo_denebola", "leo_chertan"],
  ["leo_chertan", "leo_regulus"],
  ["leo_zosma", "leo_chertan"],

  // Cygnus
  ["cyg_deneb", "cyg_sadr"],
  ["cyg_sadr", "cyg_albireo"],
  ["cyg_fawaris", "cyg_sadr"],
  ["cyg_sadr", "cyg_gienah"],

  // Lyra
  ["lyr_vega", "lyr_eps"],
  ["lyr_vega", "lyr_zeta"],
  ["lyr_eps", "lyr_zeta"],
  ["lyr_zeta", "lyr_sheliak"],
  ["lyr_sheliak", "lyr_sulafat"],
  ["lyr_sulafat", "lyr_zeta"],

  // Aquila
  ["aql_tarazed", "aql_altair"],
  ["aql_altair", "aql_alshain"],
  ["aql_alshain", "aql_theta"],
  ["aql_altair", "aql_delta"],
  ["aql_delta", "aql_zeta"],

  // Scorpius
  ["sco_graffias", "sco_dschubba"],
  ["sco_dschubba", "sco_pi"],
  ["sco_dschubba", "sco_antares"],
  ["sco_antares", "sco_tau"],
  ["sco_tau", "sco_eps"],
  ["sco_eps", "sco_sargas"],
  ["sco_sargas", "sco_shaula"],

  // Pegasus
  ["peg_markab", "peg_scheat"],
  ["peg_scheat", "and_alpheratz"],
  ["and_alpheratz", "peg_algenib"],
  ["peg_algenib", "peg_markab"],
  ["peg_markab", "peg_enif"],

  // Auriga
  ["aur_capella", "aur_menkalinan"],
  ["aur_menkalinan", "aur_mahasim"],
  ["aur_mahasim", "tau_elnath"],
  ["tau_elnath", "aur_hassaleh"],
  ["aur_hassaleh", "aur_capella"],

  // Crux
  ["cru_acrux", "cru_gacrux"],
  ["cru_mimosa", "cru_imai"],
];
