const ZombieMarketplace = artifacts.require("ZombieMarketplace");
const ZombieBattleArena = artifacts.require("ZombieBattleArena");
const utils = require("./helpers/utils");
const time = require("./helpers/time");

// JS reference implementation matching Section 4 & 6.4 bit-for-bit
function jsGetZombieBuild(dnaStr) {
  const hClass = web3.utils.soliditySha3({ t: "uint256", v: dnaStr }, { t: "string", v: "CLASS" });
  const hTrait = web3.utils.soliditySha3({ t: "uint256", v: dnaStr }, { t: "string", v: "TRAIT" });
  const hSkills = web3.utils.soliditySha3({ t: "uint256", v: dnaStr }, { t: "string", v: "SKILLS" });

  // Solidity uint8(bytes32) extracts least significant byte (byte 31)
  const classId = parseInt(hClass.slice(-2), 16) % 3;
  const traitId = parseInt(hTrait.slice(-2), 16) % 12;

  // Solidity skHash[0..2] extracts most significant bytes 0, 1, 2
  const coreSkill = parseInt(hSkills.slice(2, 4), 16) % 2;
  const tacticalSkill = parseInt(hSkills.slice(4, 6), 16) % 3;
  const sigSkill = parseInt(hSkills.slice(6, 8), 16) % 2;

  return { classId, traitId, coreSkill, tacticalSkill, sigSkill };
}

function jsGetZombieStats(dnaStr, level) {
  const { classId, traitId } = jsGetZombieBuild(dnaStr);
  const L = level === 0 ? 0 : (level > 20 ? 19 : level - 1);

  let baseHp, baseAtk, baseDef, baseEn, mov;
  if (classId === 0) {
    baseHp = 52 + Math.floor((5 * L) / 2);
    baseAtk = 11 + Math.floor((4 * L) / 5);
    baseDef = 5 + Math.floor((2 * L) / 5);
    baseEn = 85 + 3 * L;
    mov = 7;
  } else if (classId === 1) {
    baseHp = 80 + Math.floor((9 * L) / 2);
    baseAtk = 6 + Math.floor((2 * L) / 5);
    baseDef = 9 + Math.floor((4 * L) / 5);
    baseEn = 82 + Math.floor((5 * L) / 2);
    mov = 5;
  } else {
    baseHp = 66 + Math.floor((7 * L) / 2);
    baseAtk = 8 + Math.floor((3 * L) / 5);
    baseDef = 7 + Math.floor((3 * L) / 5);
    baseEn = 95 + Math.floor((7 * L) / 2);
    mov = 5;
  }

  const traitTable = [
    [100, 112, 100, 105], // 0: Frenzied (++ATK, +EN)
    [105, 112, 100, 100], // 1: Ravenous (++ATK, +HP)
    [100, 112, 105, 100], // 2: Vicious (++ATK, +DEF)
    [105, 100, 112, 100], // 3: Ossified (++DEF, +HP)
    [100, 100, 112, 105], // 4: Petrified (++DEF, +EN)
    [100, 105, 112, 100], // 5: Bony (++DEF, +ATK)
    [112, 100, 105, 100], // 6: Putrid (++HP, +DEF)
    [112, 100, 100, 105], // 7: Bloated (++HP, +EN)
    [112, 105, 100, 100], // 8: Hulking (++HP, +ATK)
    [100, 105, 100, 112], // 9: Restless (++EN, +ATK)
    [100, 100, 105, 112], // 10: Spectral (++EN, +DEF)
    [105, 100, 100, 112]  // 11: Channeling (++EN, +HP)
  ];
  const [hpMult, atkMult, defMult, enMult] = traitTable[traitId];

  const deriveStat = (tag, base, mult) => {
    const h = web3.utils.soliditySha3({ t: "uint256", v: dnaStr }, { t: "string", v: tag });
    const iv = 93 + Number(BigInt(h) % 16n);
    return Math.floor((base * iv * mult) / 10000);
  };

  return {
    maxHp: deriveStat("HP", baseHp, hpMult),
    atk: deriveStat("ATK", baseAtk, atkMult),
    def: deriveStat("DEF", baseDef, defMult),
    maxEn: deriveStat("EN", baseEn, enMult),
    mov
  };
}

contract("ZombieBattleArena", (accounts) => {
  const [owner, alice, bob, charlie] = accounts;
  const SAMPLE_REPLAY_HASH = web3.utils.keccak256("sample-turn-log-v1");

  describe("EIP-170 Bytecode Budget & Migrated Deployment State", () => {
    it("deploys both ZombieMarketplace and ZombieBattleArena strictly under 24,576 bytes", async () => {
      const marketBytes = (ZombieMarketplace.deployedBytecode.length - 2) / 2;
      const arenaBytes = (ZombieBattleArena.deployedBytecode.length - 2) / 2;

      assert.isBelow(marketBytes, 24576, `ZombieMarketplace bytecode (${marketBytes}) >= 24,576`);
      assert.isBelow(arenaBytes, 24576, `ZombieBattleArena bytecode (${arenaBytes}) >= 24,576`);
    });

    it("links contracts, preserves 5 Marketplace listings, and seeds 4 curated 5v5 AI squads", async () => {
      const market = await ZombieMarketplace.deployed();
      const arena = await ZombieBattleArena.deployed();

      assert.equal(await market.battleArena(), arena.address);
      assert.equal(await arena.zombieContract(), market.address);

      // 5 Marketplace demo listings on IDs 0..4
      const activeListings = await market.getActiveListings();
      assert.equal(activeListings.length, 5);
      for (let i = 0; i < 5; i++) {
        assert.equal(activeListings[i].toNumber(), i);
        assert.equal(await market.ownerOf(i), accounts[i + 1]);
      }

      // 4 Curated AI Presets on accounts[6..9], IDs 5..24
      assert.equal((await arena.presetCount()).toNumber(), 4);
      assert.equal((await market.getZombieCount()).toNumber(), 25);

      const expectedPresets = [
        {
          id: 0, tier: 0, name: "Crypt Initiates", owner: accounts[6],
          levels: [1, 1, 1, 2, 2],
          classCounts: { 0: 2, 1: 2, 2: 1 } // 2 Scouts, 2 Tanks, 1 Support
        },
        {
          id: 1, tier: 1, name: "Tomb Vanguard", owner: accounts[7],
          levels: [6, 6, 7, 7, 8],
          classCounts: { 0: 1, 1: 2, 2: 2 } // 1 Scout, 2 Tanks, 2 Supports
        },
        {
          id: 2, tier: 2, name: "Dread Coven", owner: accounts[8],
          levels: [13, 13, 14, 14, 15],
          classCounts: { 0: 2, 1: 1, 2: 2 } // 2 Scouts, 1 Tank, 2 Supports
        },
        {
          id: 3, tier: 3, name: "Lich King's Legion", owner: accounts[9],
          levels: [19, 19, 20, 20, 20],
          classCounts: { 0: 2, 1: 2, 2: 1 } // 2 Scouts, 2 Tanks, 1 Support
        }
      ];

      for (const exp of expectedPresets) {
        const preset = await arena.getPreset(exp.id);
        assert.equal(preset.active, true);
        assert.equal(preset.name, exp.name);
        assert.equal(preset.tier.toNumber(), exp.tier);

        const counts = { 0: 0, 1: 0, 2: 0 };
        for (let i = 0; i < 5; i++) {
          const zId = preset.zombieIds[i].toNumber();
          assert.equal(await market.ownerOf(zId), exp.owner);
          const z = await market.zombies(zId);
          assert.equal(z.level.toNumber(), exp.levels[i]);

          const build = await arena.getZombieBuildById(zId);
          counts[build.classId.toNumber()]++;
        }
        assert.deepEqual(counts, exp.classCounts, `Preset ${exp.id} class comp mismatch`);
      }
    });
  });

  describe("JS <-> Solidity Pure DNA & Stat Parity", () => {
    let market;
    let arena;

    beforeEach(async () => {
      market = await ZombieMarketplace.new({ from: owner });
      arena = await ZombieBattleArena.new(market.address, { from: owner });
      await market.setBattleArena(arena.address, { from: owner });
    });

    it("matches JS reference bit-for-bit across all 3 classes, all 12 traits, all skill indices, and Lv 1/10/20/25", async () => {
      // Deterministically gather DNAs covering all 3 classes, all 12 traits, and all skill indices
      const seenClasses = new Set();
      const seenTraits = new Set();
      const seenCore = new Set();
      const seenTact = new Set();
      const seenSig = new Set();
      const testDnas = [];

      let candidate = 1000000000000000n;
      while (
        seenClasses.size < 3 ||
        seenTraits.size < 12 ||
        seenCore.size < 2 ||
        seenTact.size < 3 ||
        seenSig.size < 2
      ) {
        const dnaStr = candidate.toString();
        const b = jsGetZombieBuild(dnaStr);
        const addsCoverage =
          !seenClasses.has(b.classId) ||
          !seenTraits.has(b.traitId) ||
          !seenCore.has(b.coreSkill) ||
          !seenTact.has(b.tacticalSkill) ||
          !seenSig.has(b.sigSkill);

        if (addsCoverage) {
          seenClasses.add(b.classId);
          seenTraits.add(b.traitId);
          seenCore.add(b.coreSkill);
          seenTact.add(b.tacticalSkill);
          seenSig.add(b.sigSkill);
          testDnas.push(dnaStr);
        }
        candidate += 100n;
      }

      assert.equal(seenClasses.size, 3);
      assert.equal(seenTraits.size, 12);
      assert.equal(seenCore.size, 2);
      assert.equal(seenTact.size, 3);
      assert.equal(seenSig.size, 2);

      const testLevels = [1, 10, 20, 25];

      for (const dnaStr of testDnas) {
        const jsBuild = jsGetZombieBuild(dnaStr);
        const solBuild = await arena.getZombieBuild(dnaStr);

        assert.equal(solBuild.classId.toNumber(), jsBuild.classId, `classId mismatch for ${dnaStr}`);
        assert.equal(solBuild.traitId.toNumber(), jsBuild.traitId, `traitId mismatch for ${dnaStr}`);
        assert.equal(solBuild.coreSkill.toNumber(), jsBuild.coreSkill, `coreSkill mismatch for ${dnaStr}`);
        assert.equal(solBuild.tacticalSkill.toNumber(), jsBuild.tacticalSkill, `tacticalSkill mismatch for ${dnaStr}`);
        assert.equal(solBuild.sigSkill.toNumber(), jsBuild.sigSkill, `sigSkill mismatch for ${dnaStr}`);

        let lv20Stats = null;
        for (const lvl of testLevels) {
          const jsStats = jsGetZombieStats(dnaStr, lvl);
          const solStats = await arena.getZombieStats(dnaStr, lvl);

          assert.equal(solStats.maxHp.toNumber(), jsStats.maxHp, `maxHp mismatch dna=${dnaStr} lv=${lvl}`);
          assert.equal(solStats.atk.toNumber(), jsStats.atk, `atk mismatch dna=${dnaStr} lv=${lvl}`);
          assert.equal(solStats.def.toNumber(), jsStats.def, `def mismatch dna=${dnaStr} lv=${lvl}`);
          assert.equal(solStats.maxEn.toNumber(), jsStats.maxEn, `maxEn mismatch dna=${dnaStr} lv=${lvl}`);
          assert.equal(solStats.mov.toNumber(), jsStats.mov, `mov mismatch dna=${dnaStr} lv=${lvl}`);

          if (lvl === 1) {
            assert.isAtLeast(solStats.maxEn.toNumber(), 75, "Lv 1 EN must allow 75 EN Signature cast");
          }
          if (lvl === 20) lv20Stats = solStats;
          if (lvl === 25) {
            // Verify Lv 25 clamps identically to Lv 20
            assert.equal(solStats.maxHp.toNumber(), lv20Stats.maxHp.toNumber());
            assert.equal(solStats.atk.toNumber(), lv20Stats.atk.toNumber());
            assert.equal(solStats.def.toNumber(), lv20Stats.def.toNumber());
            assert.equal(solStats.maxEn.toNumber(), lv20Stats.maxEn.toNumber());
            assert.equal(solStats.mov.toNumber(), lv20Stats.mov.toNumber());
          }
        }
      }

      // Verify *ById view helpers match pure derivation
      await market.mintSeededZombie(alice, "Parity Unit", testDnas[0], 10, { from: owner });
      const byIdBuild = await arena.getZombieBuildById(0);
      const pureBuild = await arena.getZombieBuild(testDnas[0]);
      assert.equal(byIdBuild.classId.toNumber(), pureBuild.classId.toNumber());
      assert.equal(byIdBuild.traitId.toNumber(), pureBuild.traitId.toNumber());

      const byIdStats = await arena.getZombieStatsById(0);
      const pureStats = await arena.getZombieStats(testDnas[0], 10);
      assert.equal(byIdStats.maxHp.toNumber(), pureStats.maxHp.toNumber());
      assert.equal(byIdStats.atk.toNumber(), pureStats.atk.toNumber());
      assert.equal(byIdStats.def.toNumber(), pureStats.def.toNumber());
      assert.equal(byIdStats.maxEn.toNumber(), pureStats.maxEn.toNumber());
      assert.equal(byIdStats.mov.toNumber(), pureStats.mov.toNumber());
    });
  });

  describe("5v5 Start Validation, Complete, Progression & Abandon Lifecycle", () => {
    let market;
    let arena;
    let aliceSquad;
    let bobSquad;
    let presetSquads;

    async function mintSquad(recipient, baseDnaPrefix, levels) {
      const ids = [];
      for (let i = 0; i < 5; i++) {
        const nextId = (await market.getZombieCount()).toNumber();
        const dna = `${baseDnaPrefix}${10 + i}00`;
        await market.mintSeededZombie(recipient, `Unit ${nextId}`, dna, levels[i], { from: owner });
        ids.push(nextId);
      }
      return ids;
    }

    beforeEach(async () => {
      market = await ZombieMarketplace.new({ from: owner });
      arena = await ZombieBattleArena.new(market.address, { from: owner });
      await market.setBattleArena(arena.address, { from: owner });

      aliceSquad = await mintSquad(alice, "111111111111", [1, 1, 1, 1, 1]);
      bobSquad = await mintSquad(bob, "222222222222", [1, 1, 1, 1, 1]);

      // Register 4 presets (Tiers 0..3)
      presetSquads = [];
      const tierLevels = [
        [1, 1, 1, 2, 2],
        [6, 6, 7, 7, 8],
        [13, 13, 14, 14, 15],
        [19, 19, 20, 20, 20]
      ];
      for (let t = 0; t < 4; t++) {
        const ids = await mintSquad(accounts[6 + t], `${3 + t}00000000000`, tierLevels[t]);
        await arena.registerPreset(t, `Preset Tier ${t}`, t, ids, { from: owner });
        presetSquads.push(ids);
      }
    });

    it("rejects invalid 5v5 battle starts (non-owned, duplicate, listed, active battle, invalid preset, self-wallet, mixed-owner)", async () => {
      // Non-owned zombie in squad
      await utils.shouldThrow(
        arena.startPresetBattle([aliceSquad[0], aliceSquad[1], aliceSquad[2], aliceSquad[3], bobSquad[0]], 0, { from: alice })
      );

      // Duplicate zombie ID in squad
      await utils.shouldThrow(
        arena.startPresetBattle([aliceSquad[0], aliceSquad[0], aliceSquad[2], aliceSquad[3], aliceSquad[4]], 0, { from: alice })
      );

      // Inactive / invalid preset ID
      await utils.shouldThrow(
        arena.startPresetBattle(aliceSquad, 9, { from: alice })
      );

      // Self-wallet battle
      await utils.shouldThrow(
        arena.startWalletBattle(aliceSquad, aliceSquad, { from: alice })
      );

      // Mixed-owner opponent squad
      await utils.shouldThrow(
        arena.startWalletBattle(
          aliceSquad,
          [bobSquad[0], bobSquad[1], bobSquad[2], bobSquad[3], presetSquads[0][0]],
          { from: alice }
        )
      );

      // Duplicate opponent ID
      await utils.shouldThrow(
        arena.startWalletBattle(
          aliceSquad,
          [bobSquad[0], bobSquad[0], bobSquad[2], bobSquad[3], bobSquad[4]],
          { from: alice }
        )
      );

      // Listed zombie in player squad
      await market.listZombie(aliceSquad[0], web3.utils.toWei("0.1", "ether"), { from: alice });
      await utils.shouldThrow(
        arena.startPresetBattle(aliceSquad, 0, { from: alice })
      );
      await market.cancelListing(aliceSquad[0], { from: alice });

      // Start valid battle, then reject starting a second active battle
      await arena.startPresetBattle(aliceSquad, 0, { from: alice });
      assert.equal((await arena.activeBattleByPlayer(alice)).toNumber(), 1);

      const extraSquad = await mintSquad(alice, "999999999999", [1, 1, 1, 1, 1]);
      await utils.shouldThrow(
        arena.startPresetBattle(extraSquad, 0, { from: alice })
      );
    });

    it("completes preset battle, stores/emits replayHash, enforces 60s cooldown, levels Lv 1 -> 2 on Tier 0 win, and never mutates opponents", async () => {
      const oppBefore = await market.zombies(presetSquads[0][0]);

      const startTx = await arena.startPresetBattle(aliceSquad, 0, { from: alice });
      const battleId = startTx.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();
      assert.equal(battleId, 1);

      // Player squad locked; opponent squad NOT locked
      for (const id of aliceSquad) {
        assert.equal(await market.zombieLocked(id), true);
      }
      for (const id of presetSquads[0]) {
        assert.equal(await market.zombieLocked(id), false);
      }

      // Invalid completeBattle calls revert
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 250, 120, 10, SAMPLE_REPLAY_HASH, { from: bob })
      );
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 250, 120, 10, "0x" + "00".repeat(32), { from: alice })
      );
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 250, 120, 0, SAMPLE_REPLAY_HASH, { from: alice })
      );
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 249, 120, 10, SAMPLE_REPLAY_HASH, { from: alice })
      );
      await utils.shouldThrow(
        arena.completeBattle(battleId, false, 120, 249, 10, SAMPLE_REPLAY_HASH, { from: alice })
      );

      // Valid completion (Tier 0 win = 80 XP -> immediate Lv 1 -> Lv 2!)
      const completeTx = await arena.completeBattle(
        battleId,
        true,
        262,
        148,
        12,
        SAMPLE_REPLAY_HASH,
        { from: alice }
      );
      const completedLog = completeTx.logs.find(l => l.event === "BattleCompleted");
      assert.isOk(completedLog);
      assert.equal(completedLog.args.replayHash, SAMPLE_REPLAY_HASH);
      assert.equal(completedLog.args.xpAwarded.toNumber(), 80);
      assert.equal(completedLog.args.playerWon, true);
      assert.equal(completedLog.args.playerScore.toNumber(), 262);
      assert.equal(completedLog.args.enemyScore.toNumber(), 148);
      assert.equal(completedLog.args.turnsPlayed.toNumber(), 12);

      // Verify stored battle state & active battle cleared
      const storedBattle = await arena.battles(battleId);
      assert.equal(storedBattle.status.toNumber(), 2); // BattleStatus.Completed
      assert.equal(storedBattle.replayHash, SAMPLE_REPLAY_HASH);
      assert.equal((await arena.activeBattleByPlayer(alice)).toNumber(), 0);

      // Cannot complete twice
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 262, 148, 12, SAMPLE_REPLAY_HASH, { from: alice })
      );

      // Verify player squad unlocked, Lv 2, 0 leftover XP, winCount == 1
      for (const id of aliceSquad) {
        assert.equal(await market.zombieLocked(id), false);
        const z = await market.zombies(id);
        assert.equal(z.level.toNumber(), 2);
        assert.equal(z.winCount.toNumber(), 1);
        assert.equal(z.lossCount.toNumber(), 0);
        assert.equal((await market.zombieXp(id)).toNumber(), 0);
      }

      // Verify ZERO mutation on opponent preset zombies
      const oppAfter = await market.zombies(presetSquads[0][0]);
      assert.equal(oppAfter.winCount.toNumber(), oppBefore.winCount.toNumber());
      assert.equal(oppAfter.lossCount.toNumber(), oppBefore.lossCount.toNumber());
      assert.equal(oppAfter.readyTime.toNumber(), oppBefore.readyTime.toNumber());
      assert.equal(oppAfter.level.toNumber(), oppBefore.level.toNumber());
      assert.equal((await market.zombieXp(presetSquads[0][0])).toNumber(), 0);

      // 60-second cooldown enforced immediately
      await utils.shouldThrow(
        arena.startPresetBattle(aliceSquad, 0, { from: alice })
      );

      // Clears after 61 seconds
      await time.increase(61);
      await arena.startPresetBattle(aliceSquad, 0, { from: alice });
      assert.equal((await arena.activeBattleByPlayer(alice)).toNumber(), 2);
    });

    it("awards exact tier-scaled XP across Presets 0..3 (win & loss), multi-level rollover, and Lv 20 cap", async () => {
      const expectedXp = [
        { tier: 0, win: 80, loss: 30 },
        { tier: 1, win: 120, loss: 45 },
        { tier: 2, win: 160, loss: 60 },
        { tier: 3, win: 200, loss: 75 }
      ];

      for (const row of expectedXp) {
        const winSquad = await mintSquad(charlie, `${6}${row.tier}0000000000`, [1, 1, 1, 1, 1]);
        const txW1 = await arena.startPresetBattle(winSquad, row.tier, { from: charlie });
        const bIdW = txW1.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();
        const txW2 = await arena.completeBattle(bIdW, true, 250, 100, 11, SAMPLE_REPLAY_HASH, { from: charlie });
        const logW = txW2.logs.find(l => l.event === "BattleCompleted");
        assert.equal(logW.args.xpAwarded.toNumber(), row.win, `Tier ${row.tier} win XP mismatch`);

        const lossSquad = await mintSquad(charlie, `${7}${row.tier}0000000000`, [1, 1, 1, 1, 1]);
        const txL1 = await arena.startPresetBattle(lossSquad, row.tier, { from: charlie });
        const bIdL = txL1.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();
        const txL2 = await arena.completeBattle(bIdL, false, 100, 250, 11, SAMPLE_REPLAY_HASH, { from: charlie });
        const logL = txL2.logs.find(l => l.event === "BattleCompleted");
        assert.equal(logL.args.xpAwarded.toNumber(), row.loss, `Tier ${row.tier} loss XP mismatch`);

        // Verify Tier 3 win (200 XP) multi-level rollover on Lv 1 unit:
        // Lv 1->2 (80 XP) + Lv 2->3 (100 XP) = 180 XP -> Lv 3 with 20 XP remaining!
        if (row.tier === 3) {
          const z = await market.zombies(winSquad[0]);
          assert.equal(z.level.toNumber(), 3, "200 XP on Lv 1 should roll over to Lv 3");
          assert.equal((await market.zombieXp(winSquad[0])).toNumber(), 20, "Remainder should be 20 XP");
        }
      }

      // Verify Lv 20 cap (Lv 19 winning 3 Tier 3 matches caps cleanly at Lv 20, 0 XP)
      const capSquad = await mintSquad(charlie, "888888888888", [19, 19, 19, 19, 20]);
      for (let match = 0; match < 3; match++) {
        if (match > 0) await time.increase(61);
        const txS = await arena.startPresetBattle(capSquad, 3, { from: charlie });
        const bId = txS.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();
        await arena.completeBattle(bId, true, 255, 190, 13, SAMPLE_REPLAY_HASH, { from: charlie });
      }
      // 3 * 200 = 600 XP >= 440 XP needed for Lv 19 -> 20
      const z19 = await market.zombies(capSquad[0]);
      const z20 = await market.zombies(capSquad[4]);
      assert.equal(z19.level.toNumber(), 20, "Lv 19 unit should cap at Lv 20");
      assert.equal((await market.zombieXp(capSquad[0])).toNumber(), 0, "XP should stop incrementing at Lv 20");
      assert.equal(z20.level.toNumber(), 20, "Lv 20 unit must stay capped at Lv 20");
      assert.equal((await market.zombieXp(capSquad[4])).toNumber(), 0);
      assert.equal(z20.winCount.toNumber(), 3);
    });

    it("computes Wallet PvP dynamic XP brackets and never mutates or locks defending squads", async () => {
      const brackets = [
        { levels: [1, 2, 3, 4, 4], expectedWin: 80, expectedLoss: 30 },       // avg 2 -> Tier 0
        { levels: [5, 6, 7, 8, 9], expectedWin: 120, expectedLoss: 45 },      // avg 7 -> Tier 1
        { levels: [11, 12, 13, 14, 15], expectedWin: 160, expectedLoss: 60 }, // avg 13 -> Tier 2
        { levels: [17, 18, 19, 20, 20], expectedWin: 200, expectedLoss: 75 }  // avg 18 -> Tier 3
      ];

      for (let i = 0; i < brackets.length; i++) {
        const br = brackets[i];
        const defenderSquad = await mintSquad(bob, `5${i}0000000000`, br.levels);

        // Even if defender lists one zombie on marketplace, async Wallet PvP still works
        await market.listZombie(defenderSquad[0], web3.utils.toWei("0.5", "ether"), { from: bob });

        const defBefore = [];
        for (const id of defenderSquad) {
          defBefore.push(await market.zombies(id));
        }

        // Win battle
        const challengerWin = await mintSquad(alice, `4${i}0000000000`, [1, 1, 1, 1, 1]);
        const sWin = await arena.startWalletBattle(challengerWin, defenderSquad, { from: alice });
        const bWin = sWin.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();

        // Defender zombies must NOT be locked during active battle
        for (const id of defenderSquad) {
          assert.equal(await market.zombieLocked(id), false);
        }

        const cWin = await arena.completeBattle(bWin, true, 250, 140, 12, SAMPLE_REPLAY_HASH, { from: alice });
        assert.equal(
          cWin.logs.find(l => l.event === "BattleCompleted").args.xpAwarded.toNumber(),
          br.expectedWin,
          `Wallet bracket ${i} win XP mismatch`
        );

        // Loss battle
        const challengerLoss = await mintSquad(charlie, `4${i + 4}0000000000`, [1, 1, 1, 1, 1]);
        const sLoss = await arena.startWalletBattle(challengerLoss, defenderSquad, { from: charlie });
        const bLoss = sLoss.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();
        const cLoss = await arena.completeBattle(bLoss, false, 140, 250, 12, SAMPLE_REPLAY_HASH, { from: charlie });
        assert.equal(
          cLoss.logs.find(l => l.event === "BattleCompleted").args.xpAwarded.toNumber(),
          br.expectedLoss,
          `Wallet bracket ${i} loss XP mismatch`
        );

        // Verify ZERO mutation on every defending wallet zombie
        for (let k = 0; k < 5; k++) {
          const id = defenderSquad[k];
          const after = await market.zombies(id);
          assert.equal(after.winCount.toNumber(), defBefore[k].winCount.toNumber());
          assert.equal(after.lossCount.toNumber(), defBefore[k].lossCount.toNumber());
          assert.equal(after.readyTime.toNumber(), defBefore[k].readyTime.toNumber());
          assert.equal(after.level.toNumber(), defBefore[k].level.toNumber());
          assert.equal((await market.zombieXp(id)).toNumber(), 0);
          assert.equal(await market.zombieLocked(id), false);
        }
      }
    });

    it("supports abandonBattle escape hatch (unlocks squad, 60s cooldown, records loss, 0 XP, allows new battle)", async () => {
      const startTx = await arena.startPresetBattle(aliceSquad, 0, { from: alice });
      const battleId = startTx.logs.find(l => l.event === "BattleStarted").args.battleId.toNumber();

      // Non-owner cannot abandon
      await utils.shouldThrow(arena.abandonBattle(battleId, { from: bob }));

      const abandonTx = await arena.abandonBattle(battleId, { from: alice });
      const abandonLog = abandonTx.logs.find(l => l.event === "BattleAbandoned");
      assert.isOk(abandonLog);
      assert.equal(abandonLog.args.battleId.toNumber(), battleId);
      assert.equal(abandonLog.args.player, alice);

      const stored = await arena.battles(battleId);
      assert.equal(stored.status.toNumber(), 3); // BattleStatus.Abandoned
      assert.equal((await arena.activeBattleByPlayer(alice)).toNumber(), 0);

      // Cannot abandon or complete after abandoning
      await utils.shouldThrow(arena.abandonBattle(battleId, { from: alice }));
      await utils.shouldThrow(
        arena.completeBattle(battleId, true, 250, 100, 10, SAMPLE_REPLAY_HASH, { from: alice })
      );

      for (const id of aliceSquad) {
        assert.equal(await market.zombieLocked(id), false);
        const z = await market.zombies(id);
        assert.equal(z.lossCount.toNumber(), 1);
        assert.equal(z.winCount.toNumber(), 0);
        assert.equal(z.level.toNumber(), 1);
        assert.equal((await market.zombieXp(id)).toNumber(), 0);
      }

      // Cooldown prevents immediate restart, clears after 61s
      await utils.shouldThrow(arena.startPresetBattle(aliceSquad, 0, { from: alice }));
      await time.increase(61);
      await arena.startPresetBattle(aliceSquad, 0, { from: alice });
      assert.equal((await arena.activeBattleByPlayer(alice)).toNumber(), 2);
    });
  });
});
