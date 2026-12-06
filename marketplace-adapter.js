/*
 * Marketplace adapter for CryptoZombies NFT Arena.
 * Supports a single contract that inherits NFT ownership (ZombieMarketplace is ZombieOwnership)
 * as well as a separate NFT/marketplace configuration.
 */
(function (root) {
  "use strict";

  function MarketAdapter(wallet, config) {
    if (!wallet || !config || !config.marketContract || !config.nftContract) {
      throw new Error("Wallet, NFT contract, and marketplace contract are required");
    }
    this.wallet = wallet;
    this.market = config.marketContract;
    this.nft = config.nftContract;
    this.methods = config.methods || {};
    // This project's listZombie() checks onlyOwnerOf() directly. An ERC-721
    // approve() call is NOT necessary for same-contract marketplace listings.
    this.directListing = config.directListing === true;
    this.afterAction = typeof config.afterAction === "function" ? config.afterAction : function () {};
  }

  function sameAddress(a, b) {
    return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
  }

  MarketAdapter.prototype.getMethod = function (key) {
    var cfg = this.methods[key];
    if (!cfg || !cfg.name || typeof cfg.args !== "function") {
      throw new Error("Configure marketplace method '" + key + "' to match the Solidity ABI");
    }
    if (!this.market.methods || typeof this.market.methods[cfg.name] !== "function") {
      throw new Error("Method '" + cfg.name + "' is missing from the deployed marketplace ABI");
    }
    return cfg;
  };

  MarketAdapter.prototype.readListing = async function (listingId) {
    var quote = this.methods.quote;
    if (!quote || !quote.name || typeof quote.args !== "function" || typeof quote.priceWei !== "function") {
      throw new Error("Configure quote: the on-chain listing getter is missing");
    }
    var listing = await this.wallet.read(this.market, quote.name, quote.args({ listingId: String(listingId) }));
    if (typeof quote.isActive === "function" && !quote.isActive(listing)) {
      throw new Error("This zombie is not currently listed for sale");
    }
    return { listing: listing, quote: quote };
  };

  MarketAdapter.prototype.list = async function (tokenId, priceEth, button) {
    await this.wallet.ensureReady();
    if (!/^\d+$/.test(String(tokenId))) throw new Error("Zombie ID must be a nonnegative integer");
    if (!/^\d+(\.\d{1,18})?$/.test(String(priceEth)) || !/[1-9]/.test(String(priceEth).replace(".", ""))) {
      throw new Error("Enter a positive ETH price with up to 18 decimal places");
    }
    var cfg = this.getMethod("list");
    var ownerMethod = this.nft.methods && (
      typeof this.nft.methods.zombieToOwner === "function" ? "zombieToOwner" :
      typeof this.nft.methods.ownerOf === "function" ? "ownerOf" : null
    );
    if (!ownerMethod) throw new Error("Zombie ownership lookup is missing from the ABI");
    var owner = await this.wallet.read(this.nft, ownerMethod, [String(tokenId)]);
    if (!sameAddress(owner, this.wallet.account)) {
      throw new Error("Only the zombie owner can list zombie #" + tokenId);
    }
    var priceWei = this.wallet.web3.utils.toWei(String(priceEth), "ether");

    if (!this.directListing) {
      var marketAddress = this.market.options && this.market.options.address;
      if (!marketAddress) throw new Error("Marketplace contract address missing");
      var approval = await this.wallet.approveForMarketplace({
        nftContract: this.nft, marketplaceAddress: marketAddress,
        tokenId: String(tokenId), button: button
      });
      if (approval === null) return null;
    }

    var self = this;
    return this.wallet.send({
      contract: this.market, methodName: cfg.name,
      args: cfg.args({ tokenId: String(tokenId), priceWei: priceWei, nftAddress: this.nft.options.address }),
      label: "List zombie #" + tokenId, button: button,
      onSuccess: function (receipt) { return self.afterAction("list", String(tokenId), receipt); }
    });
  };

  MarketAdapter.prototype.buy = async function (listingId, button) {
    if (!/^\d+$/.test(String(listingId))) throw new Error("Zombie ID must be a nonnegative integer");
    var cfg = this.getMethod("buy");
    var result = await this.readListing(listingId);
    var listing = result.listing;
    if (listing.seller && sameAddress(listing.seller, this.wallet.account)) {
      throw new Error("You cannot buy your own zombie listing");
    }
    // ALWAYS read price from the deployed contract; ignore cached UI values.
    var priceWei = String(result.quote.priceWei(listing));
    if (!/^\d+$/.test(priceWei) || priceWei === "0") {
      throw new Error("Invalid price returned by the deployed marketplace contract");
    }
    var self = this;
    return this.wallet.send({
      contract: this.market, methodName: cfg.name,
      args: cfg.args({ listingId: String(listingId), nftAddress: this.nft.options.address }),
      valueWei: cfg.payable ? priceWei : undefined,
      label: "Buy zombie #" + listingId, button: button,
      onSuccess: function (receipt) { return self.afterAction("buy", String(listingId), receipt); }
    });
  };

  MarketAdapter.prototype.cancel = async function (listingId, button) {
    if (!/^\d+$/.test(String(listingId))) throw new Error("Zombie ID must be a nonnegative integer");
    var cfg = this.getMethod("cancel");
    var result = await this.readListing(listingId);
    if (result.listing.seller && !sameAddress(result.listing.seller, this.wallet.account)) {
      throw new Error("Only the seller can cancel this listing");
    }
    var self = this;
    return this.wallet.send({
      contract: this.market, methodName: cfg.name,
      args: cfg.args({ listingId: String(listingId), nftAddress: this.nft.options.address }),
      label: "Cancel listing #" + listingId, button: button,
      onSuccess: function (receipt) { return self.afterAction("cancel", String(listingId), receipt); }
    });
  };

  if (typeof module !== "undefined" && module.exports) module.exports = MarketAdapter;
  if (root) root.CryptoZombiesMarketAdapter = MarketAdapter;
})(typeof window !== "undefined" ? window : null);
