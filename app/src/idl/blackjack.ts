/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/blackjack.json`.
 */
export type Blackjack = {
  "address": "ArqiuxBv1qrCCnaRZJuZYwuSsFwC54Rqat9RvkYZBGrk",
  "metadata": {
    "name": "blackjack",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "On-chain Blackjack on Solana"
  },
  "instructions": [
    {
      "name": "closeGame",
      "docs": [
        "Close the game account and reclaim rent.",
        "Can only be called after settle."
      ],
      "discriminator": [
        237,
        236,
        157,
        201,
        253,
        20,
        248,
        67
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "game"
          ]
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "createGame",
      "docs": [
        "Create a new game session and transfer the bet to the house vault.",
        "",
        "In local-testing mode: immediately shuffles and deals (synchronous).",
        "In production mode: sets status to AwaitingVrf, expecting a follow-up",
        "call to `start_game` after VRF fulfillment."
      ],
      "discriminator": [
        124,
        69,
        75,
        66,
        184,
        220,
        72,
        206
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "arg",
                "path": "gameId"
              }
            ]
          }
        },
        {
          "name": "houseVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "houseConfig",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "gameId",
          "type": "u64"
        },
        {
          "name": "betLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "deposit",
      "docs": [
        "Deposit SOL into the house vault. Anyone can call this."
      ],
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "depositor",
          "writable": true,
          "signer": true
        },
        {
          "name": "houseVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "doubleDown",
      "docs": [
        "Player doubles their bet, receives exactly one card, then stands."
      ],
      "discriminator": [
        224,
        14,
        59,
        137,
        102,
        107,
        222,
        109
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "game"
          ]
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        },
        {
          "name": "houseVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "hit",
      "docs": [
        "Player requests one more card."
      ],
      "discriminator": [
        237,
        225,
        125,
        176,
        242,
        47,
        187,
        184
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "game"
          ]
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "initHouse",
      "docs": [
        "Initialise the house configuration and vault PDAs.",
        "Called once by the house authority to set bet limits."
      ],
      "discriminator": [
        179,
        199,
        91,
        87,
        163,
        192,
        163,
        183
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "houseConfig",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "houseVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "minBet",
          "type": "u64"
        },
        {
          "name": "maxBet",
          "type": "u64"
        }
      ]
    },
    {
      "name": "settle",
      "docs": [
        "Settle the game — transfer winnings from the house vault to the player.",
        "Can only be called once per game (enforced by `settled` flag)."
      ],
      "discriminator": [
        175,
        42,
        185,
        87,
        144,
        131,
        102,
        212
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "game.player",
                "account": "gameState"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        },
        {
          "name": "houseConfig",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "houseVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "stand",
      "docs": [
        "Player stands — dealer draws to 17, then game resolves."
      ],
      "discriminator": [
        215,
        119,
        10,
        61,
        97,
        252,
        126,
        243
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "game"
          ]
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "startGame",
      "docs": [
        "Start the game after VRF fulfillment.",
        "",
        "In local-testing mode: no-op (create_game already dealt).",
        "In production: reads the VRF result, shuffles deck, and deals."
      ],
      "discriminator": [
        249,
        47,
        252,
        172,
        184,
        162,
        245,
        14
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true,
          "relations": [
            "game"
          ]
        },
        {
          "name": "game",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  109,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "account",
                "path": "game.game_id",
                "account": "gameState"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "vrfSeed",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "updateHouse",
      "docs": [
        "Update house configuration (authority only)."
      ],
      "discriminator": [
        13,
        153,
        166,
        250,
        48,
        39,
        227,
        200
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "houseConfig"
          ]
        },
        {
          "name": "houseConfig",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "minBet",
          "type": "u64"
        },
        {
          "name": "maxBet",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "gameState",
      "discriminator": [
        144,
        94,
        208,
        172,
        248,
        99,
        134,
        120
      ]
    },
    {
      "name": "houseConfig",
      "discriminator": [
        194,
        237,
        216,
        79,
        135,
        254,
        7,
        212
      ]
    }
  ],
  "events": [
    {
      "name": "cardDealt",
      "discriminator": [
        72,
        252,
        207,
        0,
        100,
        136,
        112,
        243
      ]
    },
    {
      "name": "gameCreated",
      "discriminator": [
        218,
        25,
        150,
        94,
        177,
        112,
        96,
        2
      ]
    },
    {
      "name": "gameResolved",
      "discriminator": [
        145,
        78,
        127,
        55,
        138,
        225,
        142,
        124
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidBet",
      "msg": "Bet must be greater than zero"
    },
    {
      "code": 6001,
      "name": "gameNotActive",
      "msg": "Game is not in an active state for this action"
    },
    {
      "code": 6002,
      "name": "cannotDoubleDown",
      "msg": "Can only double down on initial two cards"
    },
    {
      "code": 6003,
      "name": "gameNotResolved",
      "msg": "Game has not resolved yet"
    },
    {
      "code": 6004,
      "name": "deckExhausted",
      "msg": "Deck is exhausted"
    },
    {
      "code": 6005,
      "name": "overflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6006,
      "name": "betTooSmall",
      "msg": "Bet is below the minimum"
    },
    {
      "code": 6007,
      "name": "betTooLarge",
      "msg": "Bet exceeds the maximum"
    },
    {
      "code": 6008,
      "name": "alreadySettled",
      "msg": "Game has already been settled"
    },
    {
      "code": 6009,
      "name": "gameNotSettled",
      "msg": "Game must be settled before closing"
    },
    {
      "code": 6010,
      "name": "handFull",
      "msg": "Hand is full"
    },
    {
      "code": 6011,
      "name": "vrfNotFulfilled",
      "msg": "VRF randomness has not been fulfilled yet"
    },
    {
      "code": 6012,
      "name": "houseUnderfunded",
      "msg": "House vault does not have enough funds to cover this bet"
    }
  ],
  "types": [
    {
      "name": "cardDealt",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "gameId",
            "type": "u64"
          },
          {
            "name": "card",
            "type": "u8"
          },
          {
            "name": "to",
            "type": "string"
          },
          {
            "name": "handValue",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "gameCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "gameId",
            "type": "u64"
          },
          {
            "name": "bet",
            "type": "u64"
          },
          {
            "name": "playerHand",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "dealerUpCard",
            "type": "u8"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "gameStatus"
              }
            }
          }
        ]
      }
    },
    {
      "name": "gameResolved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "gameId",
            "type": "u64"
          },
          {
            "name": "result",
            "type": "string"
          },
          {
            "name": "playerValue",
            "type": "u8"
          },
          {
            "name": "dealerValue",
            "type": "u8"
          },
          {
            "name": "payout",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "gameState",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "gameId",
            "type": "u64"
          },
          {
            "name": "bet",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "gameStatus"
              }
            }
          },
          {
            "name": "settled",
            "type": "bool"
          },
          {
            "name": "cardsDealt",
            "type": "u8"
          },
          {
            "name": "playerHand",
            "type": {
              "array": [
                "u8",
                12
              ]
            }
          },
          {
            "name": "playerHandLen",
            "type": "u8"
          },
          {
            "name": "dealerHand",
            "type": {
              "array": [
                "u8",
                12
              ]
            }
          },
          {
            "name": "dealerHandLen",
            "type": "u8"
          },
          {
            "name": "deck",
            "type": {
              "array": [
                "u8",
                52
              ]
            }
          },
          {
            "name": "vrfSeed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "gameStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "playerTurn"
          },
          {
            "name": "dealerTurn"
          },
          {
            "name": "playerWon"
          },
          {
            "name": "playerBlackjack"
          },
          {
            "name": "dealerWon"
          },
          {
            "name": "push"
          },
          {
            "name": "awaitingVrf"
          }
        ]
      }
    },
    {
      "name": "houseConfig",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "minBet",
            "type": "u64"
          },
          {
            "name": "maxBet",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
