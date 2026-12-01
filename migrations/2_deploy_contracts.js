// Added file system module to allow Truffle to write files to our folder
const fs = require('fs');
var safemath = artifacts.require("./safemath.sol");
var zombiefactory = artifacts.require("./zombiefactory.sol");
var zombiefeeding = artifacts.require("./zombiefeeding.sol");
var zombiehelper = artifacts.require("./zombiehelper.sol");
var zombieattack = artifacts.require("./zombieattack.sol");
var zombieownership = artifacts.require("./zombieownership.sol");
var zombiemarketplace = artifacts.require("./zombiemarketplace.sol");

module.exports = function(deployer, network, accounts) {
    deployer.deploy(safemath);
    deployer.deploy(zombiefactory);
    deployer.deploy(zombiefeeding);
    deployer.deploy(zombiehelper);
    deployer.deploy(zombieattack);
    deployer.deploy(zombieownership);

    // Deploy ZombieMarketplace last, update cryptozombies_abi.js, and seed 5 demo listings
    deployer.deploy(zombiemarketplace).then(async (instance) => {
        const configContent = `
        var cryptoZombiesABI = ${JSON.stringify(zombiemarketplace.abi)};
        var cryptoZombiesAddress = "${zombiemarketplace.address}";
                `;
        fs.writeFileSync('./cryptozombies_abi.js', configContent);
        console.log("Auto-updated cryptozombies_abi.js with ZombieMarketplace Address and ABI!");

        const demoZombies = [
            { name: "Alpha",  account: accounts[1], price: "0.25", extraLevels: 0 }, // Level 1
            { name: "Omega",  account: accounts[2], price: "1.20", extraLevels: 2 }, // Level 3
            { name: "Rotten", account: accounts[3], price: "0.50", extraLevels: 1 }, // Level 2
            { name: "Vortex", account: accounts[4], price: "2.50", extraLevels: 4 }, // Level 5
            { name: "Biter",  account: accounts[5], price: "0.80", extraLevels: 1 }  // Level 2
        ];

        for (let i = 0; i < demoZombies.length; i++) {
            const z = demoZombies[i];
            await instance.createRandomZombie(z.name, { from: z.account });

            for (let lvl = 0; lvl < z.extraLevels; lvl++) {
                await instance.levelUp(i, {
                    from: z.account,
                    value: web3.utils.toWei("0.001", "ether")
                });
            }

            await instance.listZombie(i, web3.utils.toWei(z.price, "ether"), { from: z.account });
        }

        console.log("Seeded 5 demo zombies into the Marketplace!");
    });
};
