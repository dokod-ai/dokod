import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "产品与跨机",
    "safety": "账号与安全",
    "tasks": "任务与协作",
    "cost": "部署与费用"
  },
  "items": {
    "q13": {
      "question": "dokod 跟其他产品有什么区别？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Claude Code、Codex 等 Agent 已经很强了。dokod 想解决的是另一个问题：当你有多个任务、多台电脑，甚至多个 Agent 时，怎样让它们像一个助理一样为你工作？"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "单窗口并发，只管等验收"
              },
              {
                "kind": "text",
                "value": "：把想法直接放进一个对话框，dokod 按你的偏好拆成多条任务并行推进，并为你调度合适的 Agent 和模型、在需要时切换备用（你也可以随时自己指定），你只管守着这一个窗口验收结果。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "人走活不停，多机无缝接力"
              },
              {
                "kind": "text",
                "value": "：多台电脑平时按忙闲自动分担任务，出门说一句「转到其他电脑继续跑」、回家说「切回本地」、收工说「合并到主干」，任务在云端和本地之间无缝接力，合上电脑也能继续跑。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "人在哪，环境就在哪"
              },
              {
                "kind": "text",
                "value": "：在官方页面登录一次自己的账号，你喜欢的原生 Agent 就能直接跨电脑工作，新加电脑开箱即用；出门时在飞书、Slack、Telegram、Discord 派活收结果，或在 dokod App 里语音边走边拍板。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "省成本、提速度、保质量"
              },
              {
                "kind": "text",
                "value": "：让不同工具和模型各展所长——简单任务自动派给更快更省的模型，多任务多机并发提速，复杂改动支持跨模型互审和真浏览器带图实测，回来就能直接验收。"
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "dokod 的云端 Agent 有什么不一样？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "长任务、关机后云端继续跑，这些都有。用 dokod，一个对话就能串起云端和你手边的电脑。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "伸得到你的电脑"
              },
              {
                "kind": "text",
                "value": "：把你的电脑接入 dokod 并保持在线，云端 Agent 就能直接改里面的文件，不用先推代码、传项目。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "云端和本地随时换"
              },
              {
                "kind": "text",
                "value": "：说一句「转到云电脑继续」，Git 项目里没提交的改动也能一起带过去，回家再切回来。仓库要有可用的远程地址，不能卡在合并冲突里。Git 忽略的文件不会带过去。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "几家 Agent 一起上"
              },
              {
                "kind": "text",
                "value": "：Claude Code、Codex 用你自己的订阅，一个写，另一个审，都在同一个对话里。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "一直是你那台电脑"
              },
              {
                "kind": "text",
                "value": "：云电脑休眠再唤醒，工作区里装好的工具、下载的文件还在，不用每次从头配。免费版云电脑闲置到期会被删除，文件也会一起删除。"
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "不是把活搬到云端，是把云端接到你手边。"
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Agent 和电脑分离有什么好处？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "在 dokod 里，Agent 和干活的电脑是分开的（组合的时候不需要您进行任何额外配置）：Agent 负责思考和调度，电脑负责存放代码、运行任务。分开之后有这些好处："
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "你始终只需要跟一个助理说话"
              },
              {
                "kind": "text",
                "value": "。背后可以有多个 Agent、多个模型和多台电脑同时工作。记忆和习惯会一直积累，越用越懂你。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "装一次，所有电脑都能用，账号使用也更规范"
              },
              {
                "kind": "text",
                "value": "：安装、登录和订阅只在一处管理，新加电脑不用再逐个配置。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "放在云端，24 小时在线"
              },
              {
                "kind": "text",
                "value": "：Agent 跑在云电脑上，随时能接活，再把任务派到你手上的每一台电脑，包括你自己的电脑。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "放在本地，用你自己的账号"
              },
              {
                "kind": "text",
                "value": "：Agent 跑在你自己的电脑上，在官方页面登录，照样可以调用云端或其他电脑的算力。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "按需分配算力"
              },
              {
                "kind": "text",
                "value": "：根据任务类型和每台电脑的负载，把活派到最合适的机器，多台电脑同时开工。"
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "只有本地电脑，可以用吗？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "可以，不需要云电脑。在电脑上装好 dokod 客户端并登录，用你自己的模型订阅，Agent 就能直接在这台电脑上读写文件、跑命令。Mac 需要 Apple 芯片和 macOS 14 及以上。使用时电脑要联网、不能睡眠。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "在官方页面登录，使用你自己的账号："
              },
              {
                "kind": "text",
                "value": "Claude Code、Codex 等直接用你自己的订阅，不经过第三方反代，也不用在每台电脑重复登录。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "同样支持跨电脑 Agent 虚拟化："
              },
              {
                "kind": "text",
                "value": "让一台电脑上的原版 Agent 直接在另一台电脑上干活，沿用熟悉的工具、Skill 和项目规则，无需配置 SSH 或重复搭建环境。"
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "为什么 dokod 的 Agent 跨电脑干活，比其他产品效果更好？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "因为底层做法不一样。其他产品跨电脑通常有两种做法："
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. 远程控屏："
            },
            {
              "kind": "text",
              "value": "Agent 仍受限于一台电脑，切环境只能来回切桌面，产物也留在远端电脑上。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. 命令转发："
            },
            {
              "kind": "text",
              "value": "通过 SSH / CLI / MCP / RPC 代理转发命令会让调用链分叉——Agent 原生的 "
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
              "value": "、项目上下文、"
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": "、Skill、Hooks 与原生会话状态仍留在原机器，导致原生工具失效、项目规范被绕过，交付质量明显下滑。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod 是从操作系统内核层开始，通过虚拟化让 Agent 直接进到那台电脑的项目里干活。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Agent 如何直接操作另一台电脑："
              },
              {
                "kind": "text",
                "value": "dokod 在底层将 Agent、电脑与工具解耦，通过 Mount Namespace 与受控挂载把目标机器（云端 Linux、公司内网主机或你自己的电脑）接入 Agent 运行环境，让它像在本机一样直接读写与执行。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "还是原版 Agent："
              },
              {
                "kind": "text",
                "value": "不用魔改。以 Claude Code 为例，读文件、改文件用它自带的工具，项目上下文、"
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
      "question": "我的账号和代码会传到哪里？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "代码留在它所在的电脑上，不用先搬整个仓库，接入也不需要公网 IP。Claude Code、Codex 等订阅在官方页面登录，使用你自己的账号，凭据保存在登录的那台电脑。Agent 干活时，必要的上下文会加密传输，并发给你所用模型的服务商，对话记录保存在 dokod。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "纯出站加密通道，免迁整仓原地执行："
              },
              {
                "kind": "text",
                "value": "你自己的电脑、公司内网开发机与 GPU 机均主动发起纯出站加密连接，无需公网 SSH、入站端口或修改防火墙；无需预先迁移整个仓库，直接在原有机器上原地读写和执行，按需通过加密通道传输必要上下文与会话记录。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "在官方页面登录，使用你自己的账号："
              },
              {
                "kind": "text",
                "value": "本地 Agent 可以直接使用你在本机登录的 Claude Code / Codex 订阅。你也可以把本地电脑里的 Agent 虚拟化到云端或其他本地电脑使用，效果与原生 Agent 一致。"
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "登录一次就能操作多台电脑，账号使用规范吗？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "云电脑和本地电脑上的 Agent 都支持虚拟化。你只需在其中一台电脑上，通过官方页面登录一次自己的账号，就能让同一个 Agent 操作你的多台电脑，不用逐台登录。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "使用固定网络出口时，切换目标电脑不会改变 Agent 的出口 IP。这能减少因异地访问或频繁切换 IP 触发的安全验证。请遵守各家 AI 厂商的订阅条款，仅限本人使用。"
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "多个任务一起跑，会不会改乱代码？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "同一 Git 项目的每个任务都有自己的分支和工作树，各改各的。合并时如果改到同一处，仍可能需要处理冲突。中途换模型，也能从当前的对话和代码接着做。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Worktree 隔离与文件级冲突处理："
              },
              {
                "kind": "text",
                "value": "每个任务默认有独立分支和工作树目录，改动彼此隔离。需要共享一个工作树时，利用 dokod 内置的文件级冲突处理方案，可以按文件划分修改范围，遇到同一文件的改动先协调再继续，让任务安全并行。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "跨模型接力："
              },
              {
                "kind": "text",
                "value": "任务会话保留对话记录，工作区保留代码改动。你可以换模型续跑，也可以请另一家模型基于同一份代码现场做 Review。"
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "需求全在一个聊天窗口里说，AI 会不会变笨？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod 让主对话统筹，独立任务各自执行，避免不同需求的细节挤在同一个上下文里。"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "主对话负责调度与验收："
              },
              {
                "kind": "text",
                "value": "主窗口保留目标、关键决策和最终结论。源码细节、试错过程和编译日志留在任务里。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "每个任务有独立上下文："
              },
              {
                "kind": "text",
                "value": "查代码、改文件和跑测试都在各自的后台任务会话中完成，主对话只接收精炼的结果。"
              }
            ],
            [
              {
                "kind": "strong",
                "value": "多线并行互不干扰："
              },
              {
                "kind": "text",
                "value": "多个需求可以同时推进，各自保留上下文。主窗口保持轻量，方便你继续提问和验收。"
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "已有 Claude Code 或 Codex 订阅，还要再付模型费吗？dokod 怎么收费？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "不用。用已有订阅登录，模型用量走你自己的订阅，dokod 不再另收模型费。接入本地电脑和使用本地 Agent 也都免费。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "云电脑和云端 Agent 按沙箱使用时长收费。只有任务实际运行时，沙箱才会计时收费。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "15 美元的会员基本够一台云电脑日常工作使用。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "云端浏览器自动化测试产生的沙箱使用时长，已计入会员权益中，不额外收取沙箱时长费。"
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
              "value": "不用。用已有订阅登录，模型用量走你自己的订阅，dokod 不再另收模型费。接入本地电脑和使用本地 Agent 也都免费。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "云电脑按机器分钟计费。只有你实际使用云电脑时才计时，包括 Agent 为你执行任务的时间，任务结束后保持的一小段时间也计入；平台为自身工作唤醒云电脑的时间不计费。规格越大，按内存折算的分钟数越多。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "每个账号都会获得一次性的免费机器分钟。订阅 Lite、Plus 或 Ultra（按月或按年）后，每月还会额外获得一份机器分钟额度。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "付费套餐的额度用完后，继续使用的时长从积分中扣除；积分用完时，云电脑会在当前使用时段结束后停止，不会产生欠费。免费机器分钟用完后不会从积分扣，云电脑在当前使用时段结束后停止，升级套餐后可继续使用。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "云端浏览器（包括自动化测试）的使用时长不计入机器分钟。"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "当前价格请查看 dokod.ai 的价格页。"
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "dokod 是开源的吗？能否私有化部署，或直接配合我本地的 Claude Code / Codex 使用？",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "部分开源。Web 应用、Mac 应用、客户端 SDK 和助手提示词已以 MIT 协议开源；后端目前未开源，由 dokod 托管，因此仅靠公开仓库暂无法私有化部署。不过，你仍可直接接入本地 Claude Code / Codex 用上云端验收与预览。"
            }
          ]
        }
      ]
    }
  }
};
