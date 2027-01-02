import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Product and computers",
    "safety": "Accounts and security",
    "tasks": "Tasks and teamwork",
    "cost": "Hosting and pricing"
  },
  "items": {
    "q13": {
      "question": "What makes dokod different?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agents like Claude Code and Codex are already very capable. dokod solves a different problem: when you have multiple tasks, multiple computers, and even multiple agents, how do you make them work together for you like a single assistant?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Run tasks in parallel and review them in one window"
              },
              {
                "kind": "text",
                "value": ". Drop your ideas into one chat. Based on your preferences, dokod splits the work into parallel tasks, coordinates the right agents and models, and switches to backups when needed (or you can tell it exactly what to use). Review the results right there."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Keep work moving across computers"
              },
              {
                "kind": "text",
                "value": ". Your computers share tasks automatically based on how busy they are. Say “Continue on another computer” as you head out, “switch back to my local computer” when you get home, and “merge into the main branch” when you’re done—work hands off smoothly between the cloud and your local machines, even after you close your laptop."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Your environment follows you anywhere"
              },
              {
                "kind": "text",
                "value": ". Sign in once on the official site with your own account, and your favorite native agents can work across computers right out of the box. On the go, assign tasks and get results in Slack, Telegram, Discord, or Lark, or make decisions by voice in the dokod app."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Cut costs, speed up work, and keep quality high"
              },
              {
                "kind": "text",
                "value": ". Put each tool and model to its best use: dokod assigns simple tasks to faster, lower-cost models and runs tasks in parallel across computers. For complex changes, different models can review each other’s work, and tests in a real browser can include screenshots. The results are ready to review when you return."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "What makes dokod's cloud agents different?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Long tasks can keep running in the cloud even after you shut down your laptop. With dokod, you can also do all of this in one conversation."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Work directly on your computer."
              },
              {
                "kind": "text",
                "value": " Once you connect your computer, a cloud agent can edit files on it while it's online. No need to push your code or upload the project first."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Switch between your computer and the cloud."
              },
              {
                "kind": "text",
                "value": " Say \"Continue on the cloud computer\" and take your uncommitted Git changes with you. Switch back when you get home. The repository needs a reachable remote and no unresolved merge conflicts. Files ignored by Git stay behind."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Bring agents together."
              },
              {
                "kind": "text",
                "value": " Use your own Claude Code and Codex subscriptions. Have one write the code and the other review it, all in the same conversation."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Come back to the same computer."
              },
              {
                "kind": "text",
                "value": " Tools and files saved in your workspace are still there when your cloud computer wakes up. On the free plan, cloud computers and their files are deleted after a period of inactivity."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "Instead of moving your work to the cloud, dokod brings the cloud to you."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Why keep agents separate from computers?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "In dokod, the agent and the computers doing the work are separate (no extra setup is needed to combine them): the agent handles thinking and orchestration, while the computers store your code and run tasks. Separating them brings several benefits:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "You only ever talk to one assistant"
              },
              {
                "kind": "text",
                "value": ". Behind it, multiple agents, models, and computers can work at the same time. Its memory and habits build up over time, so it gets to know you better the more you use it."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Set up once, use on every computer, and keep account use more orderly"
              },
              {
                "kind": "text",
                "value": ": Installation, sign-in, and subscriptions are managed in one place. Adding a new computer requires no repeated setup."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Run in the cloud, online 24/7"
              },
              {
                "kind": "text",
                "value": ": Your agent runs on a cloud computer, ready to take on work anytime and dispatch tasks to every computer you have, including your own."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Run locally with your own account"
              },
              {
                "kind": "text",
                "value": ": Your agent runs on your own computer. Sign in on the official site, and it can still tap into compute in the cloud or on your other computers."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Allocate compute on demand"
              },
              {
                "kind": "text",
                "value": ": Dispatch work to the best-suited computer based on the task type and each computer’s load, so multiple computers can work in parallel."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Can I use dokod with just my local computer?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Yes — no cloud computer needed. Install and sign in to the dokod desktop app, connect your own model subscription, and agents can read and edit files and run commands directly on your computer. On a Mac, you need Apple silicon and macOS 14 or later. Your computer needs to stay online and awake while tasks run."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Sign in on the official site with your own account: "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex, and other agents use your own subscriptions directly. There is no need to use a third-party reverse proxy or sign in again on each computer."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Cross-computer agent virtualization included: "
              },
              {
                "kind": "text",
                "value": "Let the original agent on one computer work directly on another, keeping your familiar tools, Skills, and project rules with no SSH setup or environment rebuilds."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "Why do agents work better across computers with dokod than with other products?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Because dokod takes a different approach. Other products typically use one of two approaches:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Remote desktop access:"
            },
            {
              "kind": "text",
              "value": " The agent is still limited to one computer. Switching environments means switching between desktops, and the files the agent creates stay on the remote computer."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Command forwarding:"
            },
            {
              "kind": "text",
              "value": " With SSH / CLI / MCP / RPC wrappers, commands run on the target computer, but native "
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
              "value": ", project context, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks, and native session state stay on the original computer. This can break native tools, bypass project rules, and reduce the quality of the work."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod uses virtualization at the operating system kernel level to let the agent work directly in the project on the target computer."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "How an agent operates directly on another computer:"
              },
              {
                "kind": "text",
                "value": " dokod decouples the agent, Computer, and Tools under the hood, connecting the target computer (Cloud Linux, private server, or your own computer) into the agent runtime via Mount Namespaces and controlled mounts so it reads, edits, and runs directly in place."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "The same native agent:"
              },
              {
                "kind": "text",
                "value": " No modifications needed. Claude Code, for example, uses its built-in tools to read and edit files. Your project context, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": ", and Skills continue to work as usual."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Where do my account and code go?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Your code stays on the computer it lives on. There’s no need to move the whole repository first, and no public IP is required. For subscriptions such as Claude Code and Codex, you sign in on the official site with your own account, and your credentials are saved on the computer you sign in on. While an agent works, the context it needs is encrypted in transit and sent to the provider of the model you use, and your conversations are stored in dokod."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Outbound-only encrypted tunnel, in-place execution:"
              },
              {
                "kind": "text",
                "value": " Your own computer, private dev box, or GPU host initiates an outbound-only encrypted connection, with no public SSH, inbound ports, or firewall changes. You do not need to move your whole repository to the cloud; agents read, edit, and run directly on your existing host, exchanging necessary context and session records on demand over the encrypted tunnel."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Sign in on the official site with your own account:"
              },
              {
                "kind": "text",
                "value": " Local agents can use the Claude Code or Codex plan you signed in to on that computer. You can also virtualize the agent on your local computer and use it in the cloud or on another local computer, where it works just like a native agent."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Is using one sign-in across computers good practice for my account?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agents on both cloud and local computers support virtualization. Sign in once on the official site with your own account, on any one of your computers, and the same agent can operate your other computers without signing in on each one."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "With fixed network egress, switching target computers leaves the agent’s public IP unchanged. This can reduce security checks triggered by access from different locations or frequent IP changes. Keep your account personal and follow each AI provider’s subscription terms."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Will parallel tasks mess up my code?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Each task in a Git project gets its own branch and worktree, so changes stay separate. If two tasks edit the same lines, you may still have a conflict to resolve when merging. If you switch models midway, work continues from the current conversation and code."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Worktree isolation and file-level conflict handling: "
              },
              {
                "kind": "text",
                "value": "Each task gets its own branch and worktree directory by default, keeping changes separate. When tasks need to share a worktree, dokod’s built-in file-level conflict handling lets them split edits by file and coordinate changes to the same file before proceeding, so they can run safely in parallel."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Handoff between models: "
              },
              {
                "kind": "text",
                "value": "The task session keeps the conversation history, and the workspace keeps the code changes. You can switch models to continue or ask a model from another provider to review the same work in progress."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Will putting everything in one chat make the AI lose focus?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod uses the main conversation to coordinate separate tasks, so details from unrelated requests stay in their own contexts."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "The main conversation coordinates and reviews: "
              },
              {
                "kind": "text",
                "value": "It keeps your goals, key decisions, and final conclusions. Source code details, trial and error, and build logs stay with each task."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Each task has its own context: "
              },
              {
                "kind": "text",
                "value": "Code investigation, file edits, and tests take place in separate background task sessions. Only concise results come back to the main conversation."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Parallel tasks stay independent: "
              },
              {
                "kind": "text",
                "value": "Multiple requests can move forward at the same time, each with its own context. The main conversation stays lightweight so you can keep asking questions and reviewing results."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "I already pay for Claude Code or Codex. Do I pay for models again? What does dokod charge for?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "No. Sign in with the subscription you have, and model usage counts toward it. dokod doesn’t charge you for models on top. Connecting a local computer and using local agents are also free."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cloud computers and cloud agents are billed by sandbox time. Only time spent actively running tasks counts toward the bill."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "The US$15 membership is generally enough for everyday work on one cloud computer."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Your membership includes sandbox time for automated tests in the cloud browser. There’s no extra charge for that sandbox time."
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
              "value": "No. Sign in with the subscription you have, and model usage counts toward it. dokod doesn’t charge you for models on top. Connecting a local computer and using local agents are also free."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cloud Computers are billed in machine minutes. Time counts only while you are actually using the computer, including Agents working on your tasks. The short while a computer stays on after a task also counts. Time the platform wakes a computer for its own work is free. Larger computers count more minutes, in proportion to their memory."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Every account gets a one-time free allowance of machine minutes. Lite, Plus and Ultra, billed monthly or yearly, add a monthly allowance on top."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "On a paid plan, time past the allowance is deducted from your credits; if your credits run out, the Cloud Computer stops when its current session ends, so you never go into debt. Free machine minutes are never topped up from credits: once they are used up, the Cloud Computer stops when its current session ends, and upgrading lets you continue."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cloud browser sessions, including automated tests, don’t count toward machine minutes."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "For current prices, see the pricing page on dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "Is dokod open source? Can I self-host it or use it directly with Claude Code or Codex on my computer?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Partially. The web app, Mac app, client SDK, and assistant prompts are open source under MIT. The backend is not open source yet and is hosted by dokod, so self-hosting is not supported from the repository alone. You can still connect your local Claude Code or Codex installation to use cloud testing and live previews."
            }
          ]
        }
      ]
    }
  }
};
