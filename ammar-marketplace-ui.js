/*
 * Ammar's marketplace wallet integration for the existing CryptoZombies DApp.
 * Keeps the team's HTML cards, sprite engine, Solidity, and design intact.
 * Uses the same inherited ZombieMarketplace contract for ownership + listings.
 */
(function (root) {
  "use strict";

  var bridge = null;
  var market = null;
  var ready = false;
  var activeAction = false;
  var setupError = "Marketplace wallet integration has not initialized yet.";

  function status(message) {
    var el = document.getElementById("txStatus");
    if (el) el.textContent = message;
  }

  function errorText(error) {
    var msg = String((error && error.message) || error || "Unknown error");
    if (/owner|own zombie|your own|price|not currently listed|invalid|missing|wrong network|not deployed|not connected|chain|already listed|not synced/i.test(msg)) {
      return msg;
    }
    return root.CryptoZombiesWalletBridge.errorMessage(error);
  }

  function buttonFor(action, id) {
    var prefix = action === "list" ? "listZombieForSale(" : action === "cancel" ? "cancelListing(" : "buyZombie(";
    var buttons = document.querySelectorAll("button[onclick]");
    for (var i = 0; i < buttons.length; i++) {
      var handler = buttons[i].getAttribute("onclick") || "";
      if (handler.indexOf(prefix + id + ")") !== -1 || handler.indexOf(prefix + id + ",") !== -1) {
        return buttons[i];
      }
    }
    return null;
  }

  async function refreshAfterTransaction() {
    // A blockchain receipt succeeds even if one of these UI refreshes fails.
    await Promise.all([
      Promise.resolve().then(function () { return root.loadMarketplace(); }),
      Promise.resolve().then(function () { return root.getZombiesByOwner(root.userAccount); })
        .then(function (ids) { return root.displayZombies(ids); }),
      Promise.resolve().then(function () { return root.updateWalletDisplay(); })
    ]);
  }

  async function initialize(options) {
    options = options || {};
    var contract = options.contract;
    ready = false;
    if (!root.ethereum || !root.web3) {
      setupError = "MetaMask and Web3.js must be available before using the marketplace.";
      status(setupError);
      return false;
    }
    try {
      var needed = ["listZombie", "cancelListing", "buyZombie", "listings", "zombieToOwner", "getActiveListings"];
      for (var i = 0; i < needed.length; i++) {
        if (!contract || !contract.methods || typeof contract.methods[needed[i]] !== "function") {
          throw new Error("Missing marketplace ABI method: " + needed[i] + ". Deploy the updated ZombieMarketplace contract and refresh cryptozombies_abi.js.");
        }
      }
      bridge = new root.CryptoZombiesWalletBridge({
        provider: root.ethereum,
        web3: root.web3,
        // Optional: set window.CRYPTOZOMBIES_GANACHE_CHAIN_ID to your actual
        // Ganache chain ID before the scripts are loaded (e.g. 5777 or 1337).
        // Deployed-code verification below still checks address validity.
        expectedChainId: root.CRYPTOZOMBIES_GANACHE_CHAIN_ID === undefined ? null : root.CRYPTOZOMBIES_GANACHE_CHAIN_ID,
        onStatus: function (event) { status(event.message); }
      });
      // The team's existing load listener already requested MetaMask accounts.
      // A second eth_requestAccounts call uses the granted wallet permission.
      await bridge.connect();
      await bridge.checkContract(contract);
      // Verify that this deployed address exposes the marketplace bytecode,
      // not merely an older ZombieOwnership contract with a matching address.
      await bridge.read(contract, "getActiveListings", []);
      if (root.userAccount && root.userAccount.toLowerCase() !== bridge.account.toLowerCase()) {
        throw new Error("Wallet account changed during startup. Reload the page.");
      }
      market = new root.CryptoZombiesMarketAdapter(bridge, {
        marketContract: contract,
        nftContract: contract,
        directListing: true, // listZombie() has onlyOwnerOf(); no external approval
        methods: {
          list: { name: "listZombie", args: function (x) { return [x.tokenId, x.priceWei]; } },
          quote: {
            name: "listings",
            args: function (x) { return [x.listingId]; },
            priceWei: function (listing) { return listing.price; },
            isActive: function (listing) { return listing.active === true || listing.active === "true"; }
          },
          buy: { name: "buyZombie", args: function (x) { return [x.listingId]; }, payable: true },
          cancel: { name: "cancelListing", args: function (x) { return [x.listingId]; } }
        },
        afterAction: refreshAfterTransaction
      });
      ready = true;
      status("Wallet and marketplace contract verified. You can list, buy or cancel zombie NFTs.");
      return true;
    } catch (error) {
      setupError = errorText(error);
      status("Marketplace setup failed: " + setupError);
      console.error("Marketplace setup failed:", error);
      return false;
    }
  }

  async function perform(action, zombieId, callback) {
    if (!ready || !market) { status(setupError); return null; }
    if (activeAction) { status("Another marketplace transaction is in progress. Finish that first."); return null; }
    var button = buttonFor(action, zombieId);
    activeAction = true;
    if (button) button.disabled = true;
    try {
      return await callback(button);
    } catch (error) {
      console.error(action + " zombie #" + zombieId + " failed:", error);
      status(errorText(error));
      return null;
    } finally {
      activeAction = false;
      if (button && button.isConnected) button.disabled = false;
    }
  }

  function listZombieForSale(zombieId) {
    return perform("list", zombieId, async function (button) {
      var input = document.getElementById("price-" + zombieId);
      var priceEth = input ? input.value.trim() : "";
      return market.list(zombieId, priceEth, button);
    });
  }

  function cancelListing(zombieId) {
    return perform("cancel", zombieId, function (button) {
      return market.cancel(zombieId, button);
    });
  }

  function buyZombie(zombieId) {
    // Ignores any price copied from HTML: MarketAdapter.buy() reads listings(id)
    // directly from the blockchain immediately before submitting the purchase.
    return perform("buy", zombieId, function (button) {
      return market.buy(zombieId, button);
    });
  }

  root.AmmarNFTIntegration = {
    initialize: initialize,
    listZombieForSale: listZombieForSale,
    cancelListing: cancelListing,
    buyZombie: buyZombie
  };
})(typeof window !== "undefined" ? window : null);
