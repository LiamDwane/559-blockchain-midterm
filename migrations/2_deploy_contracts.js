const fs = require('fs');
const ZombieMarketplace = artifacts.require("./zombiemarketplace.sol");
const ZombieBattleArena = artifacts.require("./zombiebattlearena.sol");

const AI_PRESET_SQUADS = [
  {
    presetId: 0,
    tier: 0,
    accountIndex: 6,
    name: "Crypt Initiates",
    // 2 Tanks, 2 Scouts, 1 Support (Lv 1, 1, 1, 2, 2)
    units: [
      { name: "Crypt Brute",    dna: "1123456789011200", level: 1 }, // Tank
      { name: "Tomb Guard",     dna: "2345678912341000", level: 1 }, // Tank
      { name: "Ash Stalker",    dna: "3456789123451400", level: 1 }, // Scout
      { name: "Grave Runner",   dna: "4567891234561400", level: 2 }, // Scout
      { name: "Blight Acolyte", dna: "5678912345671700", level: 2 }  // Support
    ]
  },
  {
    presetId: 1,
    tier: 1,
    accountIndex: 7,
    name: "Tomb Vanguard",
    // 2 Tanks, 1 Scout, 2 Supports (Lv 6, 6, 7, 7, 8)
    units: [
      { name: "Iron Ossuary",   dna: "6789123456782100", level: 6 }, // Tank
      { name: "Crypt Warden",   dna: "7891234567894200", level: 6 }, // Tank
      { name: "Dusk Reaver",    dna: "8912345678912600", level: 7 }, // Scout
      { name: "Soul Weaver",    dna: "9123456789124300", level: 7 }, // Support
      { name: "Hex Cantrip",    dna: "1928374655642800", level: 8 }  // Support
    ]
  },
  {
    presetId: 2,
    tier: 2,
    accountIndex: 8,
    name: "Dread Coven",
    // 1 Tank, 2 Scouts, 2 Supports (Lv 13, 13, 14, 14, 15)
    units: [
      { name: "Marrow Titan",   dna: "2837465564735900", level: 13 }, // Tank
      { name: "Night Ripper",   dna: "3746556473821200", level: 13 }, // Scout
      { name: "Wraith Blade",   dna: "4655647382914800", level: 14 }, // Scout
      { name: "Plague Matron",  dna: "5564738291191600", level: 14 }, // Support
      { name: "Dread Oracle",   dna: "6473829119134200", level: 15 }  // Support
    ]
  },
  {
    presetId: 3,
    tier: 3,
    accountIndex: 9,
    name: "Lich King's Legion",
    // 2 Tanks, 2 Scouts, 1 Support (Lv 19, 19, 20, 20, 20)
    units: [
      { name: "Lich Bulwark",        dna: "7382911928377200", level: 19 }, // Tank
      { name: "Obsidian Juggernaut", dna: "8291192837462700", level: 19 }, // Tank
      { name: "Soul Harvester",      dna: "9119283746556100", level: 20 }, // Scout
      { name: "Grim Executioner",    dna: "1357924680248900", level: 20 }, // Scout
      { name: "Arch Necrolord",      dna: "2468013579132700", level: 20 }  // Support
    ]
  }
];

module.exports = async function(deployer, network, accounts) {
  await deployer.deploy(ZombieMarketplace);
  const marketplace = await ZombieMarketplace.deployed();

  await deployer.deploy(ZombieBattleArena, marketplace.address);
  const arena = await ZombieBattleArena.deployed();

  await marketplace.setBattleArena(arena.address, { from: accounts[0] });

  const configContent =
    `var cryptoZombiesABI = ${JSON.stringify(ZombieMarketplace.abi)};\n` +
    `var cryptoZombiesAddress = "${marketplace.address}";\n` +
    `var battleArenaABI = ${JSON.stringify(ZombieBattleArena.abi)};\n` +
    `var battleArenaAddress = "${arena.address}";\n`;

  fs.writeFileSync('./cryptozombies_abi.js', configContent);
  console.log("Auto-updated cryptozombies_abi.js with ZombieMarketplace and ZombieBattleArena ABIs & addresses!");

  // Preserve the 5 Marketplace demo listings on accounts[1..5] (Zombie IDs 0..4)
  const demoZombies = [
    { name: "Alpha",  account: accounts[1], price: "0.25", extraLevels: 0 }, // Level 1
    { name: "Omega",  account: accounts[2], price: "1.20", extraLevels: 2 }, // Level 3
    { name: "Rotten", account: accounts[3], price: "0.50", extraLevels: 1 }, // Level 2
    { name: "Vortex", account: accounts[4], price: "2.50", extraLevels: 4 }, // Level 5
    { name: "Biter",  account: accounts[5], price: "0.80", extraLevels: 1 }  // Level 2
  ];

  for (let i = 0; i < demoZombies.length; i++) {
    const z = demoZombies[i];
    await marketplace.createRandomZombie(z.name, { from: z.account });

    for (let lvl = 0; lvl < z.extraLevels; lvl++) {
      await marketplace.levelUp(i, {
        from: z.account,
        value: web3.utils.toWei("0.001", "ether")
      });
    }

    await marketplace.listZombie(i, web3.utils.toWei(z.price, "ether"), { from: z.account });
  }
  console.log("Seeded 5 demo zombies into the Marketplace (IDs 0..4)!");

  // Seed 4 curated 5v5 AI opponent squads on accounts[6..9] (Zombie IDs 5..24)
  let nextZombieId = demoZombies.length;
  for (let p = 0; p < AI_PRESET_SQUADS.length; p++) {
    const squad = AI_PRESET_SQUADS[p];
    const ownerAccount = accounts[squad.accountIndex];
    const squadIds = [];

    for (let u = 0; u < squad.units.length; u++) {
      const unit = squad.units[u];
      await marketplace.mintSeededZombie(
        ownerAccount,
        unit.name,
        unit.dna,
        unit.level,
        { from: accounts[0] }
      );
      squadIds.push(nextZombieId);
      nextZombieId++;
    }

    await arena.registerPreset(
      squad.presetId,
      squad.name,
      squad.tier,
      squadIds,
      { from: accounts[0] }
    );
  }
  console.log("Seeded 4 curated 5v5 AI opponent squads into ZombieBattleArena (IDs 5..24)!");
};
