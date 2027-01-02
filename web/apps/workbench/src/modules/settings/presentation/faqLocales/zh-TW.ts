import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "產品與跨機",
    "safety": "帳號與安全",
    "tasks": "任務與協作",
    "cost": "部署與費用"
  },
  "items": {
    "q13": {
      "question": "dokod 跟其他產品有什麼不同？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Claude Code、Codex 等 Agent 已經很強了。dokod 想解決的是另一個問題：當你有多個任務、多台電腦，甚至多個 Agent 時，怎麼讓它們像一個助理一樣為你工作？"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "一個視窗並行處理多項工作，只管驗收"
              },
              {
                "kind": "text",
                "value": "：把想法直接放進一個對話框，dokod 會依你的偏好拆成多條任務並行推進，為你調度合適的 Agent 與模型，並在需要時切換備用（你也可以隨時自行指定），你只要守著這一個視窗驗收結果。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "人離開，工作不停，多台電腦無縫接手"
              },
              {
                "kind": "text",
                "value": "：多台電腦平時依忙閒自動分擔任務，出門說一句「換到其他電腦繼續跑」、回家說「切回本機」、收工說「合併到主分支」，任務在雲端與本機之間無縫接力，闔上電腦也能繼續跑。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "人在哪，環境就在哪"
              },
              {
                "kind": "text",
                "value": "：在官方頁面登入一次自己的帳號，你喜歡的原生 Agent 就能直接跨電腦工作，新加入的電腦開箱即用；出門時在 Slack、Telegram、Discord 或 Lark 交辦任務、接收結果，或在 dokod App 裡用語音隨時做決定。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "省成本、加快速度、把關品質"
              },
              {
                "kind": "text",
                "value": "：讓不同工具與模型各展所長——簡單任務自動派給更快更省的模型，多任務多機並行提速，複雜改動支援跨模型互審與真實瀏覽器截圖實測，回來就能直接驗收。"
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "dokod 的雲端 Agent 有什麼不一樣？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "除了耗時任務能在雲端繼續跑、關掉筆電也不會中斷之外，在 dokod 裡，這些都能在同一個對話中完成："
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "直接操作你的電腦"
              },
              {
                "kind": "text",
                "value": "：把你的電腦接進 dokod 後，只要開機連網，雲端 Agent 就能直接修改裡面的檔案，不必先 push 程式碼或上傳專案。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "在你的電腦與雲端之間自由接力"
              },
              {
                "kind": "text",
                "value": "：說一句「轉到雲端電腦繼續跑」，Git 專案中尚未提交的改動也會一併帶過去；回家後還能切回本機。專案需有可存取的遠端倉庫且無未解決的合併衝突；被 Git 忽略的檔案不會跟過去。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "把多位 Agent 串起來協作"
              },
              {
                "kind": "text",
                "value": "：沿用你原本的 Claude Code、Codex 訂閱，在同一個對話裡讓一個寫、一個審，分工合作。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "一直是你熟悉的那台電腦"
              },
              {
                "kind": "text",
                "value": "：雲端電腦休眠後再喚醒，工作區裡裝好的工具和下載的檔案都還在，不用每次重新設定。免費版雲端電腦閒置到期會連同檔案一起刪除。"
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "不是把工作搬到雲端，而是把雲端接到你手邊。"
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Agent 和電腦分離有什麼好處？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "在 dokod 裡，Agent 和執行工作的電腦是分開的（組合時不需要任何額外設定）：Agent 負責思考與排程，電腦負責存放程式碼、執行任務。分開之後有以下好處："
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "你始終只需要跟一個助理說話"
              },
              {
                "kind": "text",
                "value": "。背後可以有多個 Agent、多個模型和多台電腦同時工作。記憶與習慣會持續累積，越用越懂你。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "裝一次，所有電腦都能用，帳號使用也更規範"
              },
              {
                "kind": "text",
                "value": "：安裝、登入和訂閱只在一處管理，新加電腦不用再逐台設定。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "放在雲端，24 小時線上"
              },
              {
                "kind": "text",
                "value": "：Agent 跑在雲端電腦上，隨時能接活，再把任務派到你手上的每一台電腦，包括你自己的電腦。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "放在本機，用你自己的帳號"
              },
              {
                "kind": "text",
                "value": "：Agent 跑在你自己的電腦上，在官方頁面登入，照樣可以呼叫雲端或其他電腦的算力。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "依需求分配算力"
              },
              {
                "kind": "text",
                "value": "：依照任務類型與每台電腦的負載，把工作派發到最適合的機器，多台電腦同時開工。"
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "只有本機電腦，可以用嗎？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "可以，不需要雲端電腦。在電腦上安裝 dokod 用戶端並登入，使用你自己的模型訂閱，Agent 就能直接在這台電腦上讀寫檔案、執行指令。Mac 需要 Apple 晶片與 macOS 14 以上版本。使用時電腦須保持連網且不能進入睡眠。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "在官方頁面登入，使用你自己的帳號："
              },
              {
                "kind": "text",
                "value": "Claude Code、Codex 等直接使用你自己的訂閱，無須使用第三方反向代理，也無須在每台電腦重複登入。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "同樣支援跨電腦 Agent 虛擬化："
              },
              {
                "kind": "text",
                "value": "讓一台電腦上的原版 Agent 直接在另一台電腦上工作，沿用熟悉的工具、Skill 和專案規則，不需要設定 SSH 或重複搭建環境。"
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "為什麼 dokod 的 Agent 跨電腦工作，比其他產品效果更好？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "因為底層做法不同。其他產品跨電腦通常有兩種做法："
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. 遠端桌面控制："
            },
            {
              "kind": "text",
              "value": "Agent 仍受限於單一電腦，切換環境只能來回切桌面，產出也留在遠端電腦上。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. 指令轉發："
            },
            {
              "kind": "text",
              "value": "透過 SSH / CLI / MCP / RPC 代理轉發指令會讓呼叫鏈分岔——Agent 原生的 "
            },
            {
              "kind": "code",
              "value": "Read"
            },
            {
              "kind": "text",
              "value": " / "
            },
            {
              "kind": "code",
              "value": "Edit"
            },
            {
              "kind": "text",
              "value": " / "
            },
            {
              "kind": "code",
              "value": "Bash"
            },
            {
              "kind": "text",
              "value": "、專案上下文、"
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": "、Skill、Hooks 與原生工作階段上下文都留在原機，容易導致原生工具失效、專案規則被繞過、效果打折。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod 是從作業系統核心層開始，透過虛擬化讓 Agent 直接進到那台電腦的專案裡工作。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "直接接進專案："
              },
              {
                "kind": "text",
                "value": "dokod 在底層將 Agent、電腦與工具解耦，透過 Mount Namespace 與受控掛載把目標機器（雲端 Linux、公司內網主機或你自己的電腦）接入 Agent 執行環境，讓它像在本機一樣直接讀寫與執行。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "還是原版 Agent："
              },
              {
                "kind": "text",
                "value": "不必修改原版 Agent。以 Claude Code 為例，讀檔案、改檔案用它內建的工具，專案上下文、"
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " 和 Skill 照常生效。"
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "我的帳號和程式碼會傳到哪裡？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "程式碼留在原本的電腦上，不用先搬移整個儲存庫，接入也不需要公開網路 IP。Claude Code、Codex 等訂閱在官方頁面登入，使用你自己的帳號，憑證保存在登入的那台電腦。Agent 工作時，必要的上下文會加密傳輸，並傳給你所用模型的服務商，對話紀錄保存在 dokod。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "僅透過對外加密連線，無須搬移整個儲存庫即可直接執行："
              },
              {
                "kind": "text",
                "value": "你自己的電腦、公司內網開發機與 GPU 機均主動發起純對外加密連線，無需公開 SSH、連入連接埠或修改防火牆；無需預先遷移整個儲存庫，直接在原有機器上原地讀寫和執行，依需求透過加密通道傳輸必要上下文與對話紀錄。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "在官方頁面登入，使用你自己的帳號："
              },
              {
                "kind": "text",
                "value": "本機 Agent 可以直接使用你在這台電腦登入的 Claude Code / Codex 訂閱。你也可以將本機電腦裡的 Agent 虛擬化到雲端或其他本機電腦使用，效果與原生 Agent 一致。"
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "登入一次就能操作多台電腦，帳號使用規範嗎？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "雲端電腦和本機電腦上的 Agent 都支援虛擬化。只要在其中一台電腦上，透過官方頁面登入一次自己的帳號，就能讓同一個 Agent 操作你的多台電腦，不用逐台登入。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "使用固定網路出口時，切換目標電腦不會改變 Agent 的出口 IP。這能降低因跨地區存取或頻繁切換 IP 而觸發安全驗證的機會。請遵守各家 AI 供應商的訂閱條款，僅限本人使用。"
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "多個任務一起跑，會不會改亂程式碼？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "同一個 Git 專案的每個任務都有自己的分支與工作樹，各項任務的修改彼此隔離。合併時若改到同一處，仍可能需要處理衝突。中途切換模型，也能從目前的對話和程式碼接著做。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Worktree 隔離與檔案層級的衝突處理："
              },
              {
                "kind": "text",
                "value": "每個任務預設都有獨立分支與工作樹目錄，變更彼此隔離。需要共用工作樹時，透過 dokod 內建的檔案層級衝突處理方案，可以按檔案分配修改範圍，遇到同一檔案的變更先協調再繼續，讓任務安全並行。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "跨模型接力："
              },
              {
                "kind": "text",
                "value": "任務對話保留對話紀錄，工作區保留程式碼變更。你可以更換模型繼續，也可以請另一家模型根據同一份程式碼進行審查。"
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "所有需求都在同一個聊天視窗說，AI 會不會變笨？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod 由主對話統籌，各個任務獨立執行，避免不同需求的細節擠進同一個上下文。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "主對話負責調度與驗收："
              },
              {
                "kind": "text",
                "value": "主視窗保留目標、關鍵決策與最終結論。原始碼細節、試錯過程和編譯記錄留在任務中。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "每個任務都有獨立上下文："
              },
              {
                "kind": "text",
                "value": "檢查程式碼、修改檔案與執行測試都在各自的背景任務對話中完成，主對話只接收精簡結果。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "多項任務並行、互不干擾："
              },
              {
                "kind": "text",
                "value": "多個需求可以同時推進，各自保留上下文。主視窗保持精簡，方便你繼續提問和驗收。"
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "已有 Claude Code 或 Codex 訂閱，還要再付模型費嗎？dokod 怎麼收費？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "不用。用現有訂閱登入，模型用量算在你自己的訂閱裡，dokod 不再另收模型費。連接本機電腦和使用本機 Agent 也都是免費的。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "雲端電腦和雲端 Agent 依沙箱使用時間計費。只有在任務實際執行時，沙箱才會計時收費。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "15 美元的會員方案通常就足以應付一台雲端電腦的日常工作需求。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "雲端瀏覽器自動化測試所用的沙箱時間已包含在會員權益內，不會另收沙箱使用時間費用。"
            }
          ]
        }
      ],
      "enforcedBlocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "不用。用現有訂閱登入，模型用量算在你自己的訂閱裡，dokod 不再另收模型費。連接本機電腦和使用本機 Agent 也都是免費的。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "雲端電腦依機器分鐘計費。只有你實際使用雲端電腦時才計時，包括 Agent 為你執行任務的時間，任務結束後保持的一小段時間也計入；平台為自身工作喚醒雲端電腦的時間不計費。規格越大，依記憶體折算的分鐘數越多。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "每個帳號都會獲得一次性的免費機器分鐘。訂閱 Lite、Plus 或 Ultra（月繳或年繳）後，每月還會額外獲得一份機器分鐘額度。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "付費方案的額度用完後，超出的使用時間會以點數計費。點數用完時，雲端電腦會在目前使用時段結束後停止，不會產生欠費。免費機器分鐘用完後不會扣點，雲端電腦會在目前使用時段結束後停止，升級方案後即可繼續使用。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "雲端瀏覽器（包括自動化測試）的使用時間不計入機器分鐘。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "目前價格請查看 dokod.ai 的價格頁。"
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "dokod 是開源的嗎？能否私有部署，或直接搭配我本機的 Claude Code / Codex 使用？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "部分開源。Web 應用程式、Mac 應用程式、用戶端 SDK 和助理提示詞都已依 MIT 授權條款開源。後端目前由 dokod 託管，尚未開源，因此只靠公開儲存庫的內容還無法自行部署 dokod。你仍可直接連接本機的 Claude Code 或 Codex，在雲端驗收和預覽。"
            }
          ]
        }
      ]
    }
  }
};
