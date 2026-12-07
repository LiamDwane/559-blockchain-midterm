/*
 * CryptoZombies NFT Arena - Wallet + Transaction Bridge
 * Contributor: Ammar Mohiuddin
 * Drop-in browser script for Web3.js 1.x and MetaMask. No contract or HTML replacement.
 * Always use Ganache/test ETH. Do not paste private keys into this project.
 */
(function (root) {
  "use strict";

  function errorMessage(error) {
    var message = String((error && (error.message || error.reason)) || error || "Unknown error");
    if ((error && error.code === 4001) || /user denied|user rejected|rejected the request|cancelled/i.test(message)) {
      return "Transaction was rejected in MetaMask. Nothing was submitted.";
    }
    if (/insufficient funds/i.test(message)) {
      return "This wallet does not have enough test ETH for the transaction and gas.";
    }
    if (/revert|invalid opcode|execution reverted/i.test(message)) {
      return "Smart contract rejected the transaction. Check ownership, price, approval and contract rules.";
    }
    if (/chain|network|disconnected/i.test(message)) {
      return "Wallet network issue. Check that MetaMask and Ganache use the same chain.";
    }
    return "Transaction failed. See the browser console for technical details.";
  }

  function normalizeChain(chainId) {
    if (chainId === null || chainId === undefined || chainId === "") return null;
    var n = typeof chainId === "number" ? chainId : Number(chainId);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid chain ID");
    return n;
  }

  function sameAddress(a, b) {
    return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
  }

  function WalletBridge(options) {
    options = options || {};
    this.provider = options.provider || (typeof window !== "undefined" ? window.ethereum : null);
    this.web3 = options.web3 || (typeof window !== "undefined" ? window.web3 : null);
    this.expectedChainId = normalizeChain(options.expectedChainId);
    this.onStatus = typeof options.onStatus === "function" ? options.onStatus : function () {};
    this.onWalletChanged = typeof options.onWalletChanged === "function" ? options.onWalletChanged : function () {};
    this.account = null;
    this.chainId = null;
    this.pending = false;
    this.listenersAttached = false;
  }

  WalletBridge.prototype.status = function (message, type) {
    this.onStatus({ message: message, type: type || "info" });
  };

  WalletBridge.prototype.attachListeners = function () {
    var self = this;
    if (this.listenersAttached || !this.provider || typeof this.provider.on !== "function") return;
    this.provider.on("accountsChanged", function (accounts) {
      self.account = accounts && accounts[0] ? accounts[0] : null;
      self.onWalletChanged({ account: self.account, chainId: self.chainId });
      self.status(self.account ? "Wallet account changed." : "Wallet disconnected. Connect MetaMask again.", "info");
    });
    this.provider.on("chainChanged", function (chainId) {
      try { self.chainId = normalizeChain(chainId); }
      catch (e) { self.chainId = null; }
      self.onWalletChanged({ account: self.account, chainId: self.chainId });
      self.status("Wallet network changed. Check it matches Ganache before transacting.", "info");
    });
    this.listenersAttached = true;
  };

  WalletBridge.prototype.connect = async function () {
    if (!this.provider || typeof this.provider.request !== "function") {
      throw new Error("MetaMask Ethereum provider not found");
    }
    this.attachListeners();
    var accounts = await this.provider.request({ method: "eth_requestAccounts" });
    var chainId = await this.provider.request({ method: "eth_chainId" });
    this.account = accounts && accounts[0] ? accounts[0] : null;
    this.chainId = normalizeChain(chainId);
    if (!this.account) throw new Error("No wallet account was selected");
    this.requireCorrectChain();
    this.status("Connected wallet: " + this.account.slice(0, 6) + "…" + this.account.slice(-4), "success");
    this.onWalletChanged({ account: this.account, chainId: this.chainId });
    return this.account;
  };

  WalletBridge.prototype.requireCorrectChain = function () {
    if (this.expectedChainId !== null && this.chainId !== this.expectedChainId) {
      throw new Error("Wrong network: MetaMask chain ID " + this.chainId + "; expected " + this.expectedChainId + ".");
    }
  };

  WalletBridge.prototype.ensureReady = async function () {
    if (!this.account) throw new Error("Connect MetaMask before sending a transaction.");
    if (!this.provider || typeof this.provider.request !== "function") throw new Error("MetaMask disconnected");
    var chainId = await this.provider.request({ method: "eth_chainId" });
    this.chainId = normalizeChain(chainId);
    this.requireCorrectChain();
    var accounts = await this.provider.request({ method: "eth_accounts" });
    if (!accounts || !accounts.length || !sameAddress(this.account, accounts[0])) {
      throw new Error("Wallet account changed. Reconnect before proceeding.");
    }
  };

  WalletBridge.prototype.send = async function (options) {
    options = options || {};
    var label = options.label || "Transaction";
    if (this.pending) {
      this.status("Another transaction is already pending. Please finish it first.", "warning");
      return null;
    }
    // Lock immediately to prevent double clicks during async network checks.
    this.pending = true;
    var button = options.button || null;
    if (button) button.disabled = true;
    try {
      await this.ensureReady();
      if (!options.contract || !options.contract.methods) throw new Error("Contract instance is missing");
      if (!options.methodName || typeof options.contract.methods[options.methodName] !== "function") {
        throw new Error("Contract method not found in ABI: " + String(options.methodName));
      }
      var args = options.args || [];
      var sendOptions = { from: this.account };
      if (options.valueWei !== undefined && options.valueWei !== null) sendOptions.value = String(options.valueWei);
      this.status(label + ": please confirm the transaction in MetaMask…", "info");
      var request = options.contract.methods[options.methodName].apply(null, args).send(sendOptions);
      if (request && typeof request.on === "function") {
        var self = this;
        request.on("transactionHash", function (hash) {
          self.status(label + ": submitted to Ganache (" + String(hash).slice(0, 10) + "…). Waiting for confirmation…", "info");
        });
        // Web3.js 1.x emits errors as well as rejecting the promise.
        // Attach a listener so a rejection is handled exactly once below.
        request.on("error", function () {});
      }
      var receipt = await request;
      if (!receipt || receipt.status === false || receipt.status === "0x0" || receipt.status === 0) {
        throw new Error("execution reverted: transaction unsuccessful");
      }
      this.status(label + ": confirmed on the blockchain.", "success");
      if (typeof options.onSuccess === "function") {
        try { await options.onSuccess(receipt); }
        catch (refreshError) {
          console.warn("Transaction succeeded, but UI refresh failed:", refreshError);
          this.status(label + ": confirmed, but the page could not refresh. Please reload to view the latest data.", "warning");
        }
      }
      return receipt;
    } catch (error) {
      console.error(label + " failed:", error);
      this.status(errorMessage(error), "error");
      return null;
    } finally {
      this.pending = false;
      if (button) button.disabled = false;
    }
  };

  WalletBridge.prototype.read = async function (contract, methodName, args) {
    await this.ensureReady();
    if (!contract || !contract.methods || typeof contract.methods[methodName] !== "function") {
      throw new Error("Read method not found in ABI: " + methodName);
    }
    return contract.methods[methodName].apply(null, args || []).call({ from: this.account });
  };

  WalletBridge.prototype.checkContract = async function (contract) {
    if (!this.web3 || !this.web3.eth || typeof this.web3.eth.getCode !== "function") {
      throw new Error("Web3 instance not available for deployment verification");
    }
    if (!contract || !contract.options || !contract.options.address) throw new Error("Missing deployed contract address");
    await this.ensureReady();
    var code = await this.web3.eth.getCode(contract.options.address);
    if (!code || code === "0x" || code === "0x0") {
      throw new Error("No contract deployed at this address on the selected network. Run Truffle migrate and refresh ABI/address.");
    }
    return true;
  };

  // ERC-721 approval helper: ONLY invoke in direct response to the user's List button.
  WalletBridge.prototype.approveForMarketplace = async function (options) {
    options = options || {};
    await this.ensureReady();
    var nft = options.nftContract;
    var tokenId = String(options.tokenId);
    var marketAddress = options.marketplaceAddress;
    if (!nft || !nft.methods || !marketAddress) throw new Error("NFT contract / marketplace address required");
    if (!nft.methods.ownerOf || !nft.methods.getApproved || !nft.methods.approve) {
      throw new Error("NFT ABI needs ownerOf, getApproved and approve");
    }
    var owner = await nft.methods.ownerOf(tokenId).call({ from: this.account });
    if (!sameAddress(owner, this.account)) throw new Error("This wallet does not own zombie #" + tokenId);
    var approved = await nft.methods.getApproved(tokenId).call({ from: this.account });
    if (sameAddress(approved, marketAddress)) {
      this.status("Zombie #" + tokenId + " is already approved for this marketplace.", "success");
      return { alreadyApproved: true };
    }
    return this.send({
      contract: nft,
      methodName: "approve",
      args: [marketAddress, tokenId],
      label: "Approve zombie #" + tokenId + " for marketplace",
      button: options.button
    });
  };

  WalletBridge.errorMessage = errorMessage;
  WalletBridge.sameAddress = sameAddress;
  if (typeof module !== "undefined" && module.exports) module.exports = WalletBridge;
  if (root) root.CryptoZombiesWalletBridge = WalletBridge;
})(typeof window !== "undefined" ? window : null);
