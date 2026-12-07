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

  // Battle Arena hooks & progression state
  address public battleArena;
  mapping(uint => uint32) public zombieXp;
  mapping(uint => bool) public zombieLocked;

  event ZombieListed(uint indexed zombieId, address indexed seller, uint price);
  event ZombieListingCancelled(uint indexed zombieId, address indexed seller);
  event ZombieSold(uint indexed zombieId, address indexed seller, address indexed buyer, uint price);
  event ZombieRenamed(uint indexed zombieId, string newName);
  event ThemeChanged(address indexed user, uint8 themeId, bool paid); // <-- NEW
  event BattleArenaUpdated(address indexed arena);
  event ZombieProgressed(uint indexed zombieId, uint32 xpGained, uint32 newXp, uint32 newLevel, bool won);

  modifier onlyBattleArena() {
    require(msg.sender == battleArena, "Caller is not BattleArena");
    _;
  }

  // 1. List a zombie for sale (price is in Wei)
  function listZombie(uint _zombieId, uint _price) external onlyOwnerOf(_zombieId) {
    require(!zombieLocked[_zombieId], "Zombie is locked in battle");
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
    require(!zombieLocked[_zombieId], "Zombie is locked in battle");
    Listing storage listing = listings[_zombieId];
    require(listing.active, "Zombie is not for sale");
    require(zombieToOwner[_zombieId] == listing.seller, "Seller no longer owns zombie");
    require(msg.sender != listing.seller, "You cannot buy your own zombie");
    require(msg.value == listing.price, "Incorrect Ether amount sent");

    address seller = listing.seller;
    listing.active = false;

    // Transfer zombie ownership
    ownerZombieCount[msg.sender] = ownerZombieCount[msg.sender].add(1);
    ownerZombieCount[seller] = ownerZombieCount[seller].sub(1);
    zombieToOwner[_zombieId] = msg.sender;
    zombieApprovals[_zombieId] = address(0);

    // Pay the seller in test Ether
    seller.transfer(msg.value);

    emit Transfer(seller, msg.sender, _zombieId);
    emit ZombieSold(_zombieId, seller, msg.sender, msg.value);
  }

  // Lock-guarded overrides for ERC-721 transferFrom and DNA change
  function transferFrom(address _from, address _to, uint256 _tokenId) external payable {
    require(!zombieLocked[_tokenId], "Zombie is locked in battle");
    require(zombieToOwner[_tokenId] == _from, "From address is not owner");
    require(zombieToOwner[_tokenId] == msg.sender || zombieApprovals[_tokenId] == msg.sender, "Not owner or approved");
    if (listings[_tokenId].active) {
      listings[_tokenId].active = false;
    }
    zombieApprovals[_tokenId] = address(0);
    _transfer(_from, _to, _tokenId);
  }

  function changeDna(uint _zombieId, uint _newDna) external aboveLevel(20, _zombieId) onlyOwnerOf(_zombieId) {
    require(!zombieLocked[_zombieId], "Zombie is locked in battle");
    zombies[_zombieId].dna = _newDna;
  }

  // Battle Arena admin & view helpers
  function setBattleArena(address _arena) external onlyOwner {
    require(_arena != address(0), "Invalid arena address");
    battleArena = _arena;
    emit BattleArenaUpdated(_arena);
  }

  function getZombieCount() external view returns (uint) {
    return zombies.length;
  }

  function isZombieListed(uint _zombieId) external view returns (bool) {
    return listings[_zombieId].active;
  }

  function getZombieBattleData(uint _zombieId) external view returns (
    uint dna,
    uint32 level,
    uint32 readyTime
  ) {
    require(_zombieId < zombies.length, "Zombie does not exist");
    Zombie storage z = zombies[_zombieId];
    return (z.dna, z.level, z.readyTime);
  }

  function setSquadLocked(uint[5] _zombieIds, bool _locked) external onlyBattleArena {
    for (uint i = 0; i < 5; i++) {
      zombieLocked[_zombieIds[i]] = _locked;
    }
  }

  function _xpForNextLevel(uint32 _level) internal pure returns (uint32) {
    if (_level <= 1) {
      return 80;
    }
    return uint32(80 + 20 * (uint256(_level) - 1));
  }

  function recordBattleOutcome(
    uint[5] _zombieIds,
    bool _won,
    uint32 _xpGain,
    uint32 _cooldownSeconds,
    uint32 _maxLevel
  ) external onlyBattleArena returns (uint32[5] newLevels) {
    for (uint i = 0; i < 5; i++) {
      uint id = _zombieIds[i];
      Zombie storage z = zombies[id];

      zombieLocked[id] = false;
      z.readyTime = uint32(now + _cooldownSeconds);

      if (_won) {
        z.winCount = z.winCount.add(1);
      } else {
        z.lossCount = z.lossCount.add(1);
      }

      uint32 actualXpGain = 0;
      if (z.level < _maxLevel && _xpGain > 0) {
        actualXpGain = _xpGain;
        uint32 currentXp = zombieXp[id].add(_xpGain);
        while (z.level < _maxLevel) {
          uint32 needed = _xpForNextLevel(z.level);
          if (currentXp < needed) {
            break;
          }
          currentXp = currentXp.sub(needed);
          z.level = z.level.add(1);
        }
        if (z.level >= _maxLevel) {
          currentXp = 0;
        }
        zombieXp[id] = currentXp;
      }

      newLevels[i] = z.level;
      emit ZombieProgressed(id, actualXpGain, zombieXp[id], z.level, _won);
    }
    return newLevels;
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
