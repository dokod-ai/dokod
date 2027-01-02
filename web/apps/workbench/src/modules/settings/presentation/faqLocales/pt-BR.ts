import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Produto e computadores",
    "safety": "Contas e segurança",
    "tasks": "Tarefas e colaboração",
    "cost": "Implantação e preços"
  },
  "items": {
    "q13": {
      "question": "O que diferencia o dokod dos outros produtos?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agentes como Claude Code e Codex já são muito capazes. O dokod resolve outro problema: quando você tem várias tarefas, vários computadores e até vários agentes, como fazê-los trabalhar juntos por você como um único assistente?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Tarefas em paralelo, uma só janela para conferir os resultados"
              },
              {
                "kind": "text",
                "value": ". Jogue suas ideias em um só chat. Com base nas suas preferências, o dokod divide o trabalho em tarefas paralelas, coordena os agentes e modelos certos e troca para opções de reserva quando precisa (ou você mesmo diz exatamente o que usar). Revise os resultados ali mesmo."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Você sai e o trabalho continua de um computador para outro"
              },
              {
                "kind": "text",
                "value": ". Seus computadores dividem as tarefas automaticamente conforme a carga. Diga “Continue em outro computador” ao sair, “volte para o meu computador local” ao chegar em casa e “faça merge na branch principal” ao terminar — o trabalho passa sem atrito entre a nuvem e suas máquinas locais, mesmo depois de fechar o notebook."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Seu ambiente onde você estiver"
              },
              {
                "kind": "text",
                "value": ". Faça login uma única vez no site oficial com a sua conta e seus agentes nativos favoritos já trabalham entre computadores de imediato. Na rua, passe tarefas e receba resultados pelo Slack, Telegram, Discord ou Lark, ou decida por voz no app do dokod."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Reduza custos, ganhe velocidade e mantenha a qualidade"
              },
              {
                "kind": "text",
                "value": ". Extraia o melhor de cada ferramenta e modelo: o dokod envia tarefas simples para modelos mais rápidos e baratos e roda tarefas em paralelo entre computadores. Em mudanças complexas, modelos diferentes revisam o trabalho uns dos outros e testes em um navegador real trazem capturas de tela. Tudo fica pronto para você revisar ao voltar."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "O que diferencia os agentes em nuvem do dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Tarefas longas continuam rodando na nuvem mesmo se você fechar o notebook. Com o dokod, você também faz tudo isso em uma única conversa:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Trabalhe direto no seu computador."
              },
              {
                "kind": "text",
                "value": " Depois de conectar seu computador, um agente na nuvem edita os arquivos dele enquanto estiver online, sem precisar dar push no código nem subir o projeto antes."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Alterne entre seu computador e a nuvem."
              },
              {
                "kind": "text",
                "value": " Diga “Continuar no computador em nuvem” e leve junto suas alterações Git ainda não commitadas; ao chegar em casa, volte para o seu computador. O repositório precisa ter um remote acessível e sem conflitos de merge pendentes; arquivos ignorados pelo Git ficam para trás."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Coloque agentes para colaborar."
              },
              {
                "kind": "text",
                "value": " Use suas assinaturas de Claude Code e Codex: um escreve e o outro revisa, tudo na mesma conversa."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Volte sempre ao mesmo computador."
              },
              {
                "kind": "text",
                "value": " Quando o computador em nuvem acorda, as ferramentas e arquivos do seu workspace continuam lá. No plano gratuito, computadores inativos e seus arquivos são excluídos após um período sem uso."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "Em vez de levar seu trabalho para a nuvem, o dokod traz a nuvem até você."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Quais são as vantagens de separar o Agent dos computadores?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "No dokod, o agente e os computadores que fazem o trabalho ficam separados (não é preciso nenhuma configuração extra para combiná-los): o agente cuida do raciocínio e da coordenação, enquanto os computadores guardam seu código e executam as tarefas. Essa separação traz várias vantagens:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Você fala sempre com um único assistente"
              },
              {
                "kind": "text",
                "value": ". Por trás dele, vários Agents, vários modelos e vários computadores podem trabalhar ao mesmo tempo. A memória e os seus hábitos se acumulam com o tempo, e ele entende você cada vez melhor."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Configure uma vez, use em todos os computadores e mantenha o uso da conta organizado"
              },
              {
                "kind": "text",
                "value": ": instalação, login e assinaturas ficam centralizados em um só lugar. Você não precisa configurar cada computador novo separadamente."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Na nuvem, online 24 horas por dia"
              },
              {
                "kind": "text",
                "value": ": seu agente roda em um computador na nuvem, pronto para receber trabalho a qualquer hora e distribuir tarefas para todas as suas máquinas, inclusive o seu próprio computador."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Localmente, com sua própria conta"
              },
              {
                "kind": "text",
                "value": ": o Agent roda no seu próprio computador. Você faz login na página oficial e ainda pode usar o poder computacional da nuvem ou de outros computadores."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Aloque poder computacional sob demanda"
              },
              {
                "kind": "text",
                "value": ": conforme o tipo de tarefa e a carga de cada computador, o trabalho é enviado para a máquina mais adequada, permitindo que vários computadores trabalhem ao mesmo tempo."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Posso usar o dokod apenas com meu computador local?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Sim — sem precisar de computador na nuvem. Instale o app desktop do dokod, faça login e conecte sua própria assinatura de modelos para que os agentes leiam e editem arquivos e rodem comandos direto no seu computador. No Mac, é necessário chip Apple Silicon e macOS 14 ou superior. Seu computador precisa ficar online e acordado enquanto as tarefas rodam."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Login na página oficial com sua própria conta: "
              },
              {
                "kind": "text",
                "value": "O Claude Code, o Codex e outros agentes usam diretamente suas próprias assinaturas. Não é preciso usar um proxy reverso de terceiros nem fazer login de novo em cada computador."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Virtualização de agentes entre computadores incluída: "
              },
              {
                "kind": "text",
                "value": "Deixe o agente original de um computador trabalhar diretamente em outro, mantendo suas ferramentas, Skills e regras de projeto, sem configurar SSH nem recriar o ambiente."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "Por que os agentes trabalham melhor entre computadores no dokod do que em outros produtos?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Porque a abordagem por baixo dos panos é diferente. Outros produtos costumam usar um de dois caminhos:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Área de trabalho remota:"
            },
            {
              "kind": "text",
              "value": " o agente continua preso a um só computador. Trocar de ambiente significa ficar pulando entre telas, e os arquivos gerados ficam na máquina remota."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Encaminhamento de comandos:"
            },
            {
              "kind": "text",
              "value": " com wrappers de SSH / CLI / MCP / RPC, os comandos rodam na máquina de destino, mas as ferramentas nativas "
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
              "value": ", o contexto do projeto, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks e o estado nativo da sessão ficam no computador original. Isso pode quebrar ferramentas nativas, ignorar regras do projeto e derrubar a qualidade."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "O dokod usa virtualização no nível do kernel do sistema operacional para colocar o agente direto dentro do projeto no computador de destino."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Direto no projeto:"
              },
              {
                "kind": "text",
                "value": " o dokod desacopla agente, computador e ferramentas na base, conectando a máquina de destino (Linux na nuvem, servidor interno ou seu próprio computador) ao runtime do agente via Mount Namespaces e montagens controladas para ler, editar e executar no lugar."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "O mesmo agente nativo:"
              },
              {
                "kind": "text",
                "value": " sem adaptações. O Claude Code, por exemplo, usa suas ferramentas nativas para ler e editar arquivos; o contexto do projeto, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " e Skills continuam funcionando normalmente."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Para onde vão minha conta e meu código?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Seu código fica no computador onde já está. Não é preciso mover o repositório inteiro antes nem ter IP público. Em assinaturas como Claude Code e Codex, você faz login na página oficial com sua própria conta, e as credenciais ficam salvas no computador em que você faz login. Enquanto o agente trabalha, o contexto necessário é transmitido com criptografia e enviado ao provedor do modelo que você usa, e as conversas ficam salvas no dokod."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Túnel criptografado somente de saída, execução direta no host:"
              },
              {
                "kind": "text",
                "value": " Seu próprio computador, máquina interna de desenvolvimento ou servidor GPU inicia uma conexão criptografada apenas de saída, sem SSH público, portas de entrada ou alterações de firewall. Não precisa migrar o repositório inteiro para a nuvem: os agentes leem, editam e executam direto no host original, trocando o contexto e os registros necessários sob demanda pelo túnel criptografado."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Login na página oficial com sua própria conta:"
              },
              {
                "kind": "text",
                "value": " Os agentes locais podem usar diretamente a assinatura do Claude Code ou do Codex em que você fez login naquele computador. Você também pode virtualizar o agente do seu computador local para usá-lo na nuvem ou em outro computador local, com o mesmo resultado de um agente nativo."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Usar um único login em vários computadores é uma boa prática para minha conta?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Os agentes oferecem suporte à virtualização tanto em computadores locais quanto em computadores na nuvem. Basta fazer login uma vez com sua própria conta na página oficial, em um dos seus computadores, para que o mesmo agente possa controlar vários deles sem fazer login em cada um."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Com um IP de saída fixo, o IP do agente permanece o mesmo quando você muda de computador de destino. Isso pode reduzir as verificações de segurança por acessos de locais diferentes ou mudanças frequentes de IP. Use a conta apenas para você e siga os termos de assinatura de cada provedor de IA."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Várias tarefas ao mesmo tempo podem bagunçar meu código?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cada tarefa de um projeto Git tem seu próprio branch e worktree, então as alterações ficam separadas. Se duas tarefas mexerem nas mesmas linhas, pode ser preciso resolver um conflito no merge. Se você trocar de modelo no meio, o trabalho segue da conversa e do código atuais."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Isolamento de worktrees e tratamento de conflitos por arquivo: "
              },
              {
                "kind": "text",
                "value": "Por padrão, cada tarefa tem sua própria branch e seu próprio diretório de trabalho, o que mantém as alterações separadas. Se precisarem compartilhar um worktree, o tratamento de conflitos em nível de arquivo integrado ao dokod permite dividir as edições por arquivo e coordenar mudanças no mesmo arquivo antes de prosseguir com segurança em paralelo."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Passagem de trabalho entre modelos: "
              },
              {
                "kind": "text",
                "value": "A sessão da tarefa mantém o histórico da conversa, e o espaço de trabalho guarda as alterações no código. Você pode trocar de modelo para continuar ou pedir a um modelo de outro provedor que revise o mesmo trabalho em andamento."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Se eu pedir tudo em um só chat, a IA perde o foco?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "O dokod coordena tarefas pela conversa principal e as executa separadamente. Assim, os detalhes de cada pedido ficam em seu próprio contexto."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "A conversa principal coordena e permite conferir os resultados: "
              },
              {
                "kind": "text",
                "value": "Ela guarda seus objetivos, as principais decisões e as conclusões. Detalhes do código, tentativas e logs de compilação ficam nas tarefas."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Cada tarefa tem seu próprio contexto: "
              },
              {
                "kind": "text",
                "value": "A investigação do código, a edição de arquivos e os testes acontecem em sessões separadas em segundo plano. Só os resultados resumidos voltam para a conversa principal."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Tarefas paralelas continuam independentes: "
              },
              {
                "kind": "text",
                "value": "Vários pedidos podem avançar ao mesmo tempo, cada um em seu próprio contexto. A conversa principal fica leve para você continuar fazendo perguntas e conferindo resultados."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Já pago Claude Code ou Codex. Preciso pagar os modelos de novo? O que o dokod cobra?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Não. Faça login com a assinatura que você já tem, e o uso dos modelos conta nela. O dokod não cobra os modelos à parte. Conectar um computador local e usar agentes locais também é gratuito."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Para computadores e agentes na nuvem, a cobrança é feita pelo tempo de uso do sandbox. Só é cobrado o tempo em que o sandbox está de fato executando tarefas."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "A assinatura de US$ 15 geralmente é suficiente para o trabalho diário em um computador na nuvem."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "O tempo de uso do sandbox nos testes automatizados no navegador na nuvem já está incluído na assinatura e não é cobrado à parte."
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
              "value": "Não. Faça login com a assinatura que você já tem, e o uso dos modelos conta nela. O dokod não cobra os modelos à parte. Conectar um computador local e usar agentes locais também é gratuito."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Computadores na nuvem são cobrados em minutos de máquina. Só conta o tempo em que você realmente usa o computador, incluindo agentes trabalhando nas suas tarefas. O breve tempo em que o computador fica ligado após uma tarefa também conta. O tempo em que a plataforma acorda um computador para o próprio trabalho é gratuito. Computadores maiores contam mais minutos, proporcionalmente à memória."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Toda conta recebe uma cota gratuita única de minutos de máquina. Lite, Plus e Ultra, mensais ou anuais, adicionam uma cota mensal."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Em um plano pago, o tempo além da cota é descontado dos seus créditos; se os créditos acabarem, o computador na nuvem para ao fim da sessão atual, sem nunca gerar dívida. Os minutos de máquina gratuitos nunca são completados com créditos: quando acabam, o computador na nuvem para ao fim da sessão atual, e fazer upgrade do plano permite continuar."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Sessões do navegador na nuvem, incluindo testes automatizados, não contam como minutos de máquina."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Para ver os preços atuais, consulte a página de preços do dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "O dokod é open source? Posso fazer self-hosting ou usar junto com meu Claude Code / Codex local?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Em parte. O aplicativo web, o aplicativo para Mac, o SDK cliente e os prompts do assistente estão disponíveis sob a licença MIT. O backend é hospedado pelo dokod e o código ainda não é aberto. Por isso, o repositório público por si só ainda não basta para hospedar o dokod na sua própria infraestrutura. Você pode conectar diretamente sua instalação local do Claude Code ou do Codex para executar testes e visualizar prévias na nuvem."
            }
          ]
        }
      ]
    }
  }
};
