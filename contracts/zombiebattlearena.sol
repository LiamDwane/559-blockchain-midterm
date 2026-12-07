pragma solidity ^0.4.25;

import "./ownable.sol";

interface IZombieMarketplace {
  function zombieToOwner(uint _id) external view returns (address);
  function zombieLocked(uint _id) external view returns (bool);
  function isZombieListed(uint _zombieId) external view returns (bool);
  function getZombieCount() external view returns (uint);
  function getZombieBattleData(uint _zombieId) external view returns (
    uint dna,
    uint32 level,
    uint32 readyTime
  );
  function setSquadLocked(uint[5] _zombieIds, bool _locked) external;
  function recordBattleOutcome(
    uint[5] _zombieIds,
    bool _won,
    uint32 _xpGain,
    uint32 _cooldownSeconds,
    uint32 _maxLevel
  ) external returns (uint32[5] newLevels);
}

contract ZombieBattleArena is Ownable {

  uint32 public constant BATTLE_COOLDOWN = 60;
  uint32 public constant MAX_STAT_LEVEL = 20;
  uint16 public constant WIN_ESSENCE_TARGET = 250;

  enum BattleStatus { None, Active, Completed, Abandoned }
  enum OpponentMode { Preset, Wallet }

  struct PresetSquad {
    string name;
    uint8 tier;
    uint[5] zombieIds;
    bool active;
  }

  struct Battle {
    uint id;
    address player;
    uint[5] playerZombieIds;
    OpponentMode opponentMode;
    uint8 presetId;
    address opponentOwner;
    uint[5] opponentZombieIds;
    uint32 startedAt;
    BattleStatus status;
    bool playerWon;
    uint16 playerScore;
    uint16 enemyScore;
    uint8 turnsPlayed;
    bytes32 replayHash;
  }

  IZombieMarketplace public zombieContract;
  mapping(uint8 => PresetSquad) public presets;
  uint8 public presetCount;
  Battle[] public battles;
  mapping(address => uint) public activeBattleByPlayer;

  event PresetRegistered(
    uint8 indexed presetId,
    string name,
    uint8 tier,
    uint[5] zombieIds
  );

  event BattleStarted(
    uint indexed battleId,
    address indexed player,
    uint[5] playerZombieIds,
    uint8 opponentMode,
    uint8 presetId,
    address opponentOwner,
    uint[5] opponentZombieIds
  );

  event BattleCompleted(
    uint indexed battleId,
    address indexed player,
    bool playerWon,
    uint16 playerScore,
    uint16 enemyScore,
    uint8 turnsPlayed,
    uint32 xpAwarded,
    uint32[5] newLevels,
    bytes32 replayHash
  );

  event BattleAbandoned(
    uint indexed battleId,
    address indexed player,
    uint[5] playerZombieIds
  );

  constructor(address _zombieMarketplace) public {
    require(_zombieMarketplace != address(0), "Invalid marketplace address");
    zombieContract = IZombieMarketplace(_zombieMarketplace);

    // Reserve index 0 as sentinel so activeBattleByPlayer[addr] == 0 means no active battle
    battles.length++;
    battles[0].status = BattleStatus.None;
  }

  // =========================================================================
  // Admin: Curated 5v5 AI Preset Squads
  // =========================================================================

  function registerPreset(
    uint8 _presetId,
    string _name,
    uint8 _tier,
    uint[5] _zombieIds
  ) external onlyOwner {
    require(_tier <= 3, "Invalid preset tier");
    uint totalZombies = zombieContract.getZombieCount();
    for (uint i = 0; i < 5; i++) {
      require(_zombieIds[i] < totalZombies, "Preset zombie does not exist");
      for (uint j = i + 1; j < 5; j++) {
        require(_zombieIds[i] != _zombieIds[j], "Duplicate zombie in preset");
      }
    }

    if (!presets[_presetId].active) {
      presetCount++;
    }
    presets[_presetId] = PresetSquad({
      name: _name,
      tier: _tier,
      zombieIds: _zombieIds,
      active: true
    });

    emit PresetRegistered(_presetId, _name, _tier, _zombieIds);
  }

  // =========================================================================
  // 2-Tx 5v5 Battle Lifecycle
  // =========================================================================

  function startPresetBattle(
    uint[5] _playerZombieIds,
    uint8 _presetId
  ) external returns (uint battleId) {
    PresetSquad storage preset = presets[_presetId];
    require(preset.active, "Preset is not active");

    _validatePlayerSquad(_playerZombieIds);

    uint[5] memory oppIds = preset.zombieIds;
    address oppOwner = zombieContract.zombieToOwner(oppIds[0]);

    zombieContract.setSquadLocked(_playerZombieIds, true);

    battleId = _createBattleRecord(
      msg.sender,
      _playerZombieIds,
      OpponentMode.Preset,
      _presetId,
      oppOwner,
      oppIds
    );
  }

  function startWalletBattle(
    uint[5] _playerZombieIds,
    uint[5] _opponentZombieIds
  ) external returns (uint battleId) {
    _validatePlayerSquad(_playerZombieIds);

    uint totalZombies = zombieContract.getZombieCount();
    address oppOwner = address(0);

    for (uint i = 0; i < 5; i++) {
      uint oppId = _opponentZombieIds[i];
      require(oppId < totalZombies, "Opponent zombie does not exist");
      for (uint j = i + 1; j < 5; j++) {
        require(oppId != _opponentZombieIds[j], "Duplicate opponent zombie");
      }
      address zOwner = zombieContract.zombieToOwner(oppId);
      if (i == 0) {
        oppOwner = zOwner;
        require(oppOwner != address(0), "Invalid opponent owner");
        require(oppOwner != msg.sender, "Cannot battle own wallet");
      } else {
        require(zOwner == oppOwner, "Opponent squad must have single owner");
      }
    }

    zombieContract.setSquadLocked(_playerZombieIds, true);

    battleId = _createBattleRecord(
      msg.sender,
      _playerZombieIds,
      OpponentMode.Wallet,
      0,
      oppOwner,
      _opponentZombieIds
    );
  }

  function completeBattle(
    uint _battleId,
    bool _playerWon,
    uint16 _playerScore,
    uint16 _enemyScore,
    uint8 _turnsPlayed,
    bytes32 _replayHash
  ) external {
    require(_battleId > 0 && _battleId < battles.length, "Invalid battle ID");
    Battle storage b = battles[_battleId];
    require(b.status == BattleStatus.Active, "Battle is not active");
    require(b.player == msg.sender, "Not battle owner");
    require(_replayHash != bytes32(0), "Replay hash required");
    require(_turnsPlayed > 0, "Turns played must be > 0");
    if (_playerWon) {
      require(_playerScore >= WIN_ESSENCE_TARGET, "Winning player score must be >= 250");
    } else {
      require(_enemyScore >= WIN_ESSENCE_TARGET, "Winning enemy score must be >= 250");
    }

    uint32 xpGain = _calculateBattleXp(b, _playerWon);

    b.status = BattleStatus.Completed;
    b.playerWon = _playerWon;
    b.playerScore = _playerScore;
    b.enemyScore = _enemyScore;
    b.turnsPlayed = _turnsPlayed;
    b.replayHash = _replayHash;
    activeBattleByPlayer[msg.sender] = 0;

    uint32[5] memory newLevels = zombieContract.recordBattleOutcome(
      b.playerZombieIds,
      _playerWon,
      xpGain,
      BATTLE_COOLDOWN,
      MAX_STAT_LEVEL
    );

    emit BattleCompleted(
      _battleId,
      msg.sender,
      _playerWon,
      _playerScore,
      _enemyScore,
      _turnsPlayed,
      xpGain,
      newLevels,
      _replayHash
    );
  }

  function abandonBattle(uint _battleId) external {
    require(_battleId > 0 && _battleId < battles.length, "Invalid battle ID");
    Battle storage b = battles[_battleId];
    require(b.status == BattleStatus.Active, "Battle is not active");
    require(b.player == msg.sender, "Not battle owner");

    b.status = BattleStatus.Abandoned;
    activeBattleByPlayer[msg.sender] = 0;

    zombieContract.recordBattleOutcome(
      b.playerZombieIds,
      false,
      0,
      BATTLE_COOLDOWN,
      MAX_STAT_LEVEL
    );

    emit BattleAbandoned(_battleId, msg.sender, b.playerZombieIds);
  }

  // =========================================================================
  // Pure DNA -> Class / Trait / Stats / Skills Derivation (Section 4 & 6.4)
  // =========================================================================

  function getZombieBuild(uint256 _dna)
    public
    pure
    returns (
      uint8 classId,
      uint8 traitId,
      uint8 coreSkill,
      uint8 tacticalSkill,
      uint8 sigSkill
    )
  {
    classId = uint8(keccak256(abi.encodePacked(_dna, "CLASS"))) % 3;
    traitId = uint8(keccak256(abi.encodePacked(_dna, "TRAIT"))) % 12;

    bytes32 skHash = keccak256(abi.encodePacked(_dna, "SKILLS"));
    coreSkill = uint8(skHash[0]) % 2;
    tacticalSkill = uint8(skHash[1]) % 3;
    sigSkill = uint8(skHash[2]) % 2;
  }

  function getZombieStats(uint256 _dna, uint32 _level)
    public
    pure
    returns (
      uint16 maxHp,
      uint16 atk,
      uint16 def,
      uint16 maxEn,
      uint8 mov
    )
  {
    uint8 classId = uint8(keccak256(abi.encodePacked(_dna, "CLASS"))) % 3;
    uint8 traitId = uint8(keccak256(abi.encodePacked(_dna, "TRAIT"))) % 12;
    uint256 L = (_level == 0 ? 0 : (_level > MAX_STAT_LEVEL ? uint256(MAX_STAT_LEVEL - 1) : uint256(_level) - 1));

    uint256[4] memory base;
    (base, mov) = _getBaseStats(classId, L);
    uint256[4] memory mult = _getTraitMultipliers(traitId);

    maxHp = _deriveStat(_dna, "HP", base[0], mult[0]);
    atk = _deriveStat(_dna, "ATK", base[1], mult[1]);
    def = _deriveStat(_dna, "DEF", base[2], mult[2]);
    maxEn = _deriveStat(_dna, "EN", base[3], mult[3]);
  }

  // =========================================================================
  // View Helpers (Solidity 0.4.25 Stack-Safe)
  // =========================================================================

  function getZombieBuildById(uint _zombieId)
    external
    view
    returns (
      uint8 classId,
      uint8 traitId,
      uint8 coreSkill,
      uint8 tacticalSkill,
      uint8 sigSkill
    )
  {
    uint dna;
    (dna, , ) = zombieContract.getZombieBattleData(_zombieId);
    return getZombieBuild(dna);
  }

  function getZombieStatsById(uint _zombieId)
    external
    view
    returns (
      uint16 maxHp,
      uint16 atk,
      uint16 def,
      uint16 maxEn,
      uint8 mov
    )
  {
    uint dna;
    uint32 level;
    (dna, level, ) = zombieContract.getZombieBattleData(_zombieId);
    return getZombieStats(dna, level);
  }

  function getPreset(uint8 _presetId)
    external
    view
    returns (
      string name,
      uint8 tier,
      uint[5] zombieIds,
      bool active
    )
  {
    PresetSquad storage p = presets[_presetId];
    return (p.name, p.tier, p.zombieIds, p.active);
  }

  function getBattleSquads(uint _battleId)
    external
    view
    returns (
      uint[5] playerZombieIds,
      uint[5] opponentZombieIds
    )
  {
    require(_battleId > 0 && _battleId < battles.length, "Invalid battle ID");
    Battle storage b = battles[_battleId];
    return (b.playerZombieIds, b.opponentZombieIds);
  }

  function getBattleCount() external view returns (uint) {
    return battles.length;
  }

  // =========================================================================
  // Internal Helpers
  // =========================================================================

  function _validatePlayerSquad(uint[5] _playerZombieIds) internal view {
    require(activeBattleByPlayer[msg.sender] == 0, "Active battle already in progress");
    uint totalZombies = zombieContract.getZombieCount();

    for (uint i = 0; i < 5; i++) {
      uint id = _playerZombieIds[i];
      require(id < totalZombies, "Player zombie does not exist");
      for (uint j = i + 1; j < 5; j++) {
        require(id != _playerZombieIds[j], "Duplicate zombie in squad");
      }
      require(zombieContract.zombieToOwner(id) == msg.sender, "Caller does not own zombie");
      require(!zombieContract.zombieLocked(id), "Zombie is locked in battle");
      require(!zombieContract.isZombieListed(id), "Zombie is listed on marketplace");

      uint32 readyTime;
      (, , readyTime) = zombieContract.getZombieBattleData(id);
      require(readyTime <= uint32(now), "Zombie is on cooldown");
    }
  }

  function _createBattleRecord(
    address _player,
    uint[5] _playerZombieIds,
    OpponentMode _mode,
    uint8 _presetId,
    address _opponentOwner,
    uint[5] _opponentZombieIds
  ) internal returns (uint battleId) {
    battleId = battles.length;
    battles.length++;

    Battle storage b = battles[battleId];
    b.id = battleId;
    b.player = _player;
    b.playerZombieIds = _playerZombieIds;
    b.opponentMode = _mode;
    b.presetId = _presetId;
    b.opponentOwner = _opponentOwner;
    b.opponentZombieIds = _opponentZombieIds;
    b.startedAt = uint32(now);
    b.status = BattleStatus.Active;

    activeBattleByPlayer[_player] = battleId;

    emit BattleStarted(
      battleId,
      _player,
      _playerZombieIds,
      uint8(_mode),
      _presetId,
      _opponentOwner,
      _opponentZombieIds
    );
  }

  function _calculateBattleXp(Battle storage _b, bool _playerWon) internal view returns (uint32) {
    uint8 tier;
    if (_b.opponentMode == OpponentMode.Preset) {
      tier = presets[_b.presetId].tier;
    } else {
      uint32 levelSum = 0;
      for (uint i = 0; i < 5; i++) {
        uint32 oppLevel;
        (, oppLevel, ) = zombieContract.getZombieBattleData(_b.opponentZombieIds[i]);
        if (oppLevel > MAX_STAT_LEVEL) {
          oppLevel = MAX_STAT_LEVEL;
        }
        levelSum += oppLevel;
      }
      uint32 avgLevel = levelSum / 5;
      tier = _tierFromAvgLevel(avgLevel);
    }
    return _xpForTier(tier, _playerWon);
  }

  function _tierFromAvgLevel(uint32 _avgLevel) internal pure returns (uint8) {
    if (_avgLevel <= 4) {
      return 0;
    } else if (_avgLevel <= 10) {
      return 1;
    } else if (_avgLevel <= 16) {
      return 2;
    }
    return 3;
  }

  function _xpForTier(uint8 _tier, bool _won) internal pure returns (uint32) {
    if (_tier == 0) {
      return _won ? 80 : 30;
    } else if (_tier == 1) {
      return _won ? 120 : 45;
    } else if (_tier == 2) {
      return _won ? 160 : 60;
    }
    return _won ? 200 : 75;
  }

  function _getBaseStats(uint8 _classId, uint256 _L)
    internal
    pure
    returns (uint256[4] memory base, uint8 mov)
  {
    // Normalized EN curve across all 3 classes: 85 + 3 * L (85 -> 142 base, Lv 1 min 79 >= 75)
    base[3] = 85 + 3 * _L;

    if (_classId == 0) {
      // Scout
      base[0] = 52 + (5 * _L) / 2;
      base[1] = 11 + (4 * _L) / 5;
      base[2] = 5 + (2 * _L) / 5;
      mov = 7;
    } else if (_classId == 1) {
      // Tank
      base[0] = 80 + (9 * _L) / 2;
      base[1] = 6 + (2 * _L) / 5;
      base[2] = 9 + (4 * _L) / 5;
      mov = 5;
    } else {
      // Support (matches Scout HP & DEF survivability)
      base[0] = 52 + (5 * _L) / 2;
      base[1] = 8 + (3 * _L) / 5;
      base[2] = 5 + (2 * _L) / 5;
      mov = 5;
    }
  }

  function _getTraitMultipliers(uint8 _traitId)
    internal
    pure
    returns (uint256[4] memory mult)
  {
    mult[0] = 100; // HP
    mult[1] = 100; // ATK
    mult[2] = 100; // DEF
    mult[3] = 100; // EN

    if (_traitId == 0) {        // Frenzied (++ATK, +EN)
      mult[1] = 112;
      mult[3] = 105;
    } else if (_traitId == 1) { // Ravenous (++ATK, +HP)
      mult[1] = 112;
      mult[0] = 105;
    } else if (_traitId == 2) { // Vicious (++ATK, +DEF)
      mult[1] = 112;
      mult[2] = 105;
    } else if (_traitId == 3) { // Ossified (++DEF, +HP)
      mult[2] = 112;
      mult[0] = 105;
    } else if (_traitId == 4) { // Petrified (++DEF, +EN)
      mult[2] = 112;
      mult[3] = 105;
    } else if (_traitId == 5) { // Bony (++DEF, +ATK)
      mult[2] = 112;
      mult[1] = 105;
    } else if (_traitId == 6) { // Putrid (++HP, +DEF)
      mult[0] = 112;
      mult[2] = 105;
    } else if (_traitId == 7) { // Bloated (++HP, +EN)
      mult[0] = 112;
      mult[3] = 105;
    } else if (_traitId == 8) { // Hulking (++HP, +ATK)
      mult[0] = 112;
      mult[1] = 105;
    } else if (_traitId == 9) { // Restless (++EN, +ATK)
      mult[3] = 112;
      mult[1] = 105;
    } else if (_traitId == 10) { // Spectral (++EN, +DEF)
      mult[3] = 112;
      mult[2] = 105;
    } else {                    // Channeling (++EN, +HP)
      mult[3] = 112;
      mult[0] = 105;
    }
  }

  function _deriveStat(
    uint256 _dna,
    string _tag,
    uint256 _base,
    uint256 _traitMult
  ) internal pure returns (uint16) {
    uint256 iv = 93 + (uint256(keccak256(abi.encodePacked(_dna, _tag))) % 16);
    return uint16((_base * iv * _traitMult) / 10000);
  }
}
