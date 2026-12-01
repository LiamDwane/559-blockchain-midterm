pragma solidity ^0.4.25;

import "./zombieownership.sol";

contract ZombieMarketplace is ZombieOwnership {

  struct Listing {
    address seller;
    uint price;
    bool active;
  }

  uint public renameFee = 0.005 ether;
  uint public themeChangeFee = 0.005 ether;            // <-- NEW

  // Maps a zombie ID to its marketplace listing
  mapping(uint => Listing) public listings;
  mapping(address => uint8) public userTheme;          // <-- NEW
  mapping(address => bool) public hasChosenTheme;      // <-- NEW

  event ZombieListed(uint indexed zombieId, address indexed seller, uint price);
  event ZombieListingCancelled(uint indexed zombieId, address indexed seller);
  event ZombieSold(uint indexed zombieId, address indexed seller, address indexed buyer, uint price);
  event ZombieRenamed(uint indexed zombieId, string newName);
  event ThemeChanged(address indexed user, uint8 themeId, bool paid); // <-- NEW

  // 1. List a zombie for sale (price is in Wei)
  function listZombie(uint _zombieId, uint _price) external onlyOwnerOf(_zombieId) {
    require(_price > 0, "Price must be greater than 0");
    require(!listings[_zombieId].active, "Zombie is already listed");

    listings[_zombieId] = Listing(msg.sender, _price, true);
    emit ZombieListed(_zombieId, msg.sender, _price);
  }

  // 2. Cancel an active listing
  function cancelListing(uint _zombieId) external onlyOwnerOf(_zombieId) {
    require(listings[_zombieId].active, "Zombie is not listed");

    listings[_zombieId].active = false;
    emit ZombieListingCancelled(_zombieId, msg.sender);
  }

  // 3. Buy a listed zombie with test Ether
  function buyZombie(uint _zombieId) external payable {
    Listing storage listing = listings[_zombieId];
    require(listing.active, "Zombie is not for sale");
    require(msg.sender != listing.seller, "You cannot buy your own zombie");
    require(msg.value == listing.price, "Incorrect Ether amount sent");

    address seller = listing.seller;
    listing.active = false;

    // Transfer zombie ownership
    ownerZombieCount[msg.sender] = ownerZombieCount[msg.sender].add(1);
    ownerZombieCount[seller] = ownerZombieCount[seller].sub(1);
    zombieToOwner[_zombieId] = msg.sender;

    // Pay the seller in test Ether
    seller.transfer(msg.value);

    emit Transfer(seller, msg.sender, _zombieId);
    emit ZombieSold(_zombieId, seller, msg.sender, msg.value);
  }

  // 4. Paid rename for any zombie you own
  function paidChangeName(uint _zombieId, string _newName) external payable onlyOwnerOf(_zombieId) {
    require(msg.value == renameFee, "Incorrect rename fee");
    require(bytes(_newName).length > 0, "Name cannot be empty");

    zombies[_zombieId].name = _newName;
    emit ZombieRenamed(_zombieId, _newName);
  }

  // 5. First theme selection is free; subsequent changes cost 0.005 ETH
  function setTheme(uint8 _themeId) external payable {
    require(_themeId < 10, "Invalid theme ID");

    bool paid = false;
    if (!hasChosenTheme[msg.sender]) {
      hasChosenTheme[msg.sender] = true;
    } else {
      require(msg.value == themeChangeFee, "Incorrect theme change fee");
      paid = true;
    }

    userTheme[msg.sender] = _themeId;
    emit ThemeChanged(msg.sender, _themeId, paid);
  }

  // 6. Return an array of all currently listed zombie IDs
  function getActiveListings() external view returns (uint[]) {
    uint activeCount = 0;
    for (uint i = 0; i < zombies.length; i++) {
      if (listings[i].active) {
        activeCount++;
      }
    }

    uint[] memory result = new uint[](activeCount);
    uint counter = 0;
    for (uint j = 0; j < zombies.length; j++) {
      if (listings[j].active) {
        result[counter] = j;
        counter++;
      }
    }
    return result;
  }
}
