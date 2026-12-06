const ZombieMarketplace = artifacts.require("ZombieMarketplace");
const utils = require("./helpers/utils");

contract("ZombieMarketplace", (accounts) => {
  const [owner, alice, bob, charlie, mockArena] = accounts;
  let market;

  beforeEach(async () => {
    market = await ZombieMarketplace.new({ from: owner });
  });

  describe("EIP-170 Bytecode Budget", () => {
    it("deploys strictly under the 24,576-byte EIP-170 limit", async () => {
      const deployedHex = ZombieMarketplace.deployedBytecode;
      const byteLength = (deployedHex.length - 2) / 2;
      assert.isBelow(
        byteLength,
        24576,
        `ZombieMarketplace deployed bytecode (${byteLength} bytes) exceeds 24,576-byte EIP-170 cap`
      );
    });
  });

  describe("Starter Minting (5 Free Mints & mintStarterSquad)", () => {
    it("allows up to 5 free mints via createRandomZombie and reverts on the 6th", async () => {
      for (let i = 0; i < 5; i++) {
        await market.createRandomZombie(`Starter ${i}`, { from: alice });
      }
      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 5);
      assert.equal((await market.balanceOf(alice)).toNumber(), 5);

      await utils.shouldThrow(
        market.createRandomZombie("Starter 6", { from: alice })
      );
    });

    it("mints all 5 starter zombies in 1 tx via mintStarterSquad with distinct DNAs", async () => {
      await market.mintStarterSquad({ from: alice });

      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 5);
      assert.equal((await market.balanceOf(alice)).toNumber(), 5);

      const expectedNames = [
        "Crypt Ghoul",
        "Risen Revenant",
        "Hollow Wraith",
        "Bone Acolyte",
        "Grave Banshee"
      ];
      const dnaSet = new Set();

      for (let i = 0; i < 5; i++) {
        const z = await market.zombies(i);
        assert.equal(z.name, expectedNames[i]);
        assert.equal(z.level.toNumber(), 1);
        assert.equal(z.dna.mod(web3.utils.toBN(100)).toNumber(), 0, "DNA should preserve last 2 digits = 00");
        dnaSet.add(z.dna.toString());
      }
      assert.equal(dnaSet.size, 5, "Starter squad zombies must have unique DNAs");

      // Calling mintStarterSquad again must revert
      await utils.shouldThrow(market.mintStarterSquad({ from: alice }));
    });

    it("mintStarterSquad mints only remaining free slots after partial createRandomZombie", async () => {
      await market.createRandomZombie("Custom 1", { from: alice });
      await market.createRandomZombie("Custom 2", { from: alice });
      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 2);

      await market.mintStarterSquad({ from: alice });
      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 5);
      assert.equal((await market.balanceOf(alice)).toNumber(), 5);
    });

    it("selling or transferring a starter zombie does NOT reset freeMintsUsed", async () => {
      await market.mintStarterSquad({ from: alice });
      const price = web3.utils.toWei("0.1", "ether");

      await market.listZombie(0, price, { from: alice });
      await market.buyZombie(0, { from: bob, value: price });
      await market.transferFrom(alice, bob, 1, { from: alice });

      assert.equal((await market.balanceOf(alice)).toNumber(), 3);
      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 5);

      await utils.shouldThrow(
        market.createRandomZombie("Farmed Free", { from: alice })
      );
      await utils.shouldThrow(market.mintStarterSquad({ from: alice }));
    });
  });

  describe("Paid Extra Minting, Unique DNA & Immediate Readiness", () => {
    it("allows unlimited paid mintExtraZombie at 0.01 ETH and rejects wrong ETH amounts", async () => {
      await market.mintStarterSquad({ from: alice });
      const fee = web3.utils.toWei("0.01", "ether");

      await utils.shouldThrow(
        market.mintExtraZombie("Too Cheap", { from: alice, value: 0 })
      );
      await utils.shouldThrow(
        market.mintExtraZombie("Too Expensive", {
          from: alice,
          value: web3.utils.toWei("0.02", "ether")
        })
      );

      await market.mintExtraZombie("Extra 1", { from: alice, value: fee });
      await market.mintExtraZombie("Extra 2", { from: alice, value: fee });

      assert.equal((await market.balanceOf(alice)).toNumber(), 7);
      assert.equal((await market.freeMintsUsed(alice)).toNumber(), 5);
    });

    it("generates unique 16-digit DNAs even when names are identical", async () => {
      await market.createRandomZombie("Clone", { from: alice });
      await market.createRandomZombie("Clone", { from: alice });
      await market.createRandomZombie("Clone", { from: bob });

      const z0 = await market.zombies(0);
      const z1 = await market.zombies(1);
      const z2 = await market.zombies(2);

      const dnas = new Set([z0.dna.toString(), z1.dna.toString(), z2.dna.toString()]);
      assert.equal(dnas.size, 3, "Identical names must roll unique DNAs");
    });

    it("initializes newly minted zombies as immediately ready (readyTime <= block.timestamp)", async () => {
      const tx = await market.createRandomZombie("Instant", { from: alice });
      const block = await web3.eth.getBlock(tx.receipt.blockNumber);
      const z = await market.zombies(0);

      assert.isAtMost(
        z.readyTime.toNumber(),
        Number(block.timestamp),
        "Newly minted zombie must be immediately ready"
      );
    });

    it("allows onlyOwner to update extraMintFee and mintSeededZombie", async () => {
      const newFee = web3.utils.toWei("0.02", "ether");
      await utils.shouldThrow(market.setExtraMintFee(newFee, { from: alice }));
      await market.setExtraMintFee(newFee, { from: owner });
      assert.equal((await market.extraMintFee()).toString(), newFee);

      await utils.shouldThrow(
        market.mintSeededZombie(bob, "Unauthorized", "1123456789011200", 10, { from: alice })
      );

      await market.mintSeededZombie(bob, "Seeded Boss", "1123456789011200", 15, { from: owner });
      const z = await market.zombies(0);
      assert.equal(z.name, "Seeded Boss");
      assert.equal(z.dna.toString(), "1123456789011200");
      assert.equal(z.level.toNumber(), 15);
      assert.equal(await market.ownerOf(0), bob);
      assert.equal((await market.freeMintsUsed(bob)).toNumber(), 0, "Seeded mint must not consume freeMintsUsed");
    });
  });

  describe("Marketplace Trading & _transfer Approved-Caller Fix", () => {
    it("supports list, cancel, and buy flows", async () => {
      await market.createRandomZombie("Trader", { from: alice });
      const price = web3.utils.toWei("0.5", "ether");

      await market.listZombie(0, price, { from: alice });
      assert.equal(await market.isZombieListed(0), true);

      await market.cancelListing(0, { from: alice });
      assert.equal(await market.isZombieListed(0), false);

      await market.listZombie(0, price, { from: alice });
      await market.buyZombie(0, { from: bob, value: price });

      assert.equal(await market.ownerOf(0), bob);
      assert.equal(await market.isZombieListed(0), false);
      assert.equal((await market.balanceOf(alice)).toNumber(), 0);
      assert.equal((await market.balanceOf(bob)).toNumber(), 1);
    });

    it("decrements ownerZombieCount[_from] (not msg.sender) when approved address calls transferFrom", async () => {
      await market.createRandomZombie("Alice Z1", { from: alice });
      await market.createRandomZombie("Alice Z2", { from: alice });
      // Bob has 0 zombies; old bug underflowed ownerZombieCount[bob] when bob called transferFrom!
      assert.equal((await market.balanceOf(bob)).toNumber(), 0);

      await market.approve(bob, 0, { from: alice });
      await market.transferFrom(alice, charlie, 0, { from: bob });

      assert.equal(await market.ownerOf(0), charlie);
      assert.equal((await market.balanceOf(alice)).toNumber(), 1);
      assert.equal((await market.balanceOf(bob)).toNumber(), 0);
      assert.equal((await market.balanceOf(charlie)).toNumber(), 1);

      // Reusing cleared approval must fail
      await utils.shouldThrow(
        market.transferFrom(charlie, bob, 0, { from: bob })
      );
    });
  });

  describe("Battle Lock Enforcement & Access Control", () => {
    it("enforces onlyOwner on setBattleArena and onlyBattleArena on lock/progression hooks", async () => {
      await market.mintStarterSquad({ from: alice });
      const squad = [0, 1, 2, 3, 4];

      await utils.shouldThrow(market.setBattleArena(mockArena, { from: alice }));
      await market.setBattleArena(mockArena, { from: owner });
      assert.equal(await market.battleArena(), mockArena);

      await utils.shouldThrow(market.setSquadLocked(squad, true, { from: alice }));
      await utils.shouldThrow(market.setSquadLocked(squad, true, { from: owner }));
      await utils.shouldThrow(
        market.recordBattleOutcome(squad, true, 80, 60, 20, { from: owner })
      );

      // Authorized battleArena succeeds
      await market.setSquadLocked(squad, true, { from: mockArena });
      assert.equal(await market.zombieLocked(0), true);
    });

    it("blocks listZombie, buyZombie, transferFrom, and changeDna while zombieLocked is true", async () => {
      await market.setBattleArena(mockArena, { from: owner });

      // Mint a Lv 20 zombie for alice so changeDna is eligible once unlocked
      for (let i = 0; i < 5; i++) {
        await market.mintSeededZombie(alice, `Locked ${i}`, `1123456789011${i}00`, 20, { from: owner });
      }
      // Pre-list zombie 1 before locking to also verify buyZombie lock guard
      const price = web3.utils.toWei("0.1", "ether");
      await market.listZombie(1, price, { from: alice });

      const squad = [0, 1, 2, 3, 4];
      await market.setSquadLocked(squad, true, { from: mockArena });

      await utils.shouldThrow(market.listZombie(0, price, { from: alice }));
      await utils.shouldThrow(market.buyZombie(1, { from: bob, value: price }));
      await utils.shouldThrow(market.transferFrom(alice, bob, 0, { from: alice }));
      await utils.shouldThrow(market.changeDna(0, "9999999999999900", { from: alice }));

      // Unlocking restores all operations
      await market.setSquadLocked(squad, false, { from: mockArena });
      await market.changeDna(0, "9999999999999900", { from: alice });
      assert.equal((await market.zombies(0)).dna.toString(), "9999999999999900");

      await market.listZombie(0, price, { from: alice });
      assert.equal(await market.isZombieListed(0), true);

      await market.transferFrom(alice, bob, 2, { from: alice });
      assert.equal(await market.ownerOf(2), bob);
    });
  });
});
