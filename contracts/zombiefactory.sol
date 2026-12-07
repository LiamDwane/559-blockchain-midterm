pragma solidity ^0.4.25;

import "./ownable.sol";
import "./safemath.sol";

contract ZombieFactory is Ownable {

  using SafeMath for uint256;
  using SafeMath32 for uint32;
  using SafeMath16 for uint16;

  event NewZombie(uint zombieId, string name, uint dna);

  uint dnaDigits = 16;
  uint dnaModulus = 10 ** dnaDigits;
  uint cooldownTime = 1 days;

  uint8 public constant FREE_MINT_LIMIT = 5;
  uint public extraMintFee = 0.01 ether;

  struct Zombie {
    string name;
    uint dna;
    uint32 level;
    uint32 readyTime;
    uint16 winCount;
    uint16 lossCount;
  }

  Zombie[] public zombies;

  mapping (uint => address) public zombieToOwner;
  mapping (address => uint) ownerZombieCount;
  mapping (address => uint8) public freeMintsUsed;

  function _createZombie(string _name, uint _dna) internal {
    uint id = zombies.push(Zombie(_name, _dna, 1, uint32(now), 0, 0)) - 1;
    zombieToOwner[id] = msg.sender;
    ownerZombieCount[msg.sender] = ownerZombieCount[msg.sender].add(1);
    emit NewZombie(id, _name, _dna);
  }

  function _generateRandomDna(string _str) private view returns (uint) {
    bytes32 prevHash = block.number > 0 ? blockhash(block.number - 1) : bytes32(0);
    uint rand = uint(keccak256(abi.encodePacked(_str, msg.sender, zombies.length, now, prevHash)));
    return rand % dnaModulus;
  }

  function createRandomZombie(string _name) public {
    require(freeMintsUsed[msg.sender] < FREE_MINT_LIMIT, "Free mint limit reached");
    freeMintsUsed[msg.sender] = freeMintsUsed[msg.sender] + 1;
    uint randDna = _generateRandomDna(_name);
    randDna = randDna - randDna % 100;
    _createZombie(_name, randDna);
  }

  function mintStarterSquad() external {
    uint8 used = freeMintsUsed[msg.sender];
    require(used < FREE_MINT_LIMIT, "Free mint limit reached");

    string[5] memory starterNames;
    starterNames[0] = "Crypt Ghoul";
    starterNames[1] = "Risen Revenant";
    starterNames[2] = "Hollow Wraith";
    starterNames[3] = "Bone Acolyte";
    starterNames[4] = "Grave Banshee";

    for (uint8 i = used; i < FREE_MINT_LIMIT; i++) {
      freeMintsUsed[msg.sender] = i + 1;
      uint randDna = _generateRandomDna(starterNames[i]);
      randDna = randDna - randDna % 100;
      _createZombie(starterNames[i], randDna);
    }
  }

  function mintExtraZombie(string _name) external payable {
    require(msg.value == extraMintFee, "Incorrect extra mint fee");
    uint randDna = _generateRandomDna(_name);
    randDna = randDna - randDna % 100;
    _createZombie(_name, randDna);
  }

  function setExtraMintFee(uint _fee) external onlyOwner {
    extraMintFee = _fee;
  }

  function mintSeededZombie(
    address _to,
    string _name,
    uint _dna,
    uint32 _level
  ) external onlyOwner returns (uint) {
    require(_to != address(0), "Invalid recipient");
    require(_level >= 1, "Level must be >= 1");
    require(_dna < dnaModulus, "DNA out of range");

    uint id = zombies.push(Zombie(_name, _dna, _level, uint32(now), 0, 0)) - 1;
    zombieToOwner[id] = _to;
    ownerZombieCount[_to] = ownerZombieCount[_to].add(1);
    emit NewZombie(id, _name, _dna);
    return id;
  }

}
