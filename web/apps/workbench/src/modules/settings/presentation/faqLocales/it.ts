import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Prodotto e computer",
    "safety": "Account e sicurezza",
    "tasks": "Attività e collaborazione",
    "cost": "Hosting e prezzi"
  },
  "items": {
    "q13": {
      "question": "Che cosa distingue dokod dagli altri prodotti?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agenti come Claude Code e Codex sono già molto capaci. dokod risolve un altro problema: quando hai più attività, più computer e persino più agenti, come farli lavorare insieme per te come un unico assistente?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Attività in parallelo, una sola finestra per verificare tutto"
              },
              {
                "kind": "text",
                "value": ". Metti le tue idee in un’unica chat. In base alle tue preferenze, dokod divide il lavoro in attività parallele, coordina gli agenti e i modelli giusti e passa al backup quando serve (oppure puoi indicargli esattamente cosa usare). Rivedi i risultati lì dentro."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Il lavoro prosegue da un computer all’altro anche quando esci"
              },
              {
                "kind": "text",
                "value": ". I tuoi computer si dividono automaticamente il lavoro in base al carico. Di’ «Continua su un altro computer» quando esci, «torna sul mio computer locale» quando rientri e «fai merge sul branch principale» a lavoro finito: le attività passano senza interruzioni tra cloud e computer locali, anche quando chiudi il portatile."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Il tuo ambiente sempre con te"
              },
              {
                "kind": "text",
                "value": ". Accedi una volta sul sito ufficiale con il tuo account e i tuoi agenti nativi preferiti lavorano subito su più computer. Fuori casa, assegna compiti e ricevi i risultati su Slack, Telegram, Discord o Lark, oppure decidi a voce nell’app dokod."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Riduci i costi, vai più veloce e mantieni alta la qualità"
              },
              {
                "kind": "text",
                "value": ". Sfrutta al meglio ogni strumento e modello: dokod affida i compiti semplici a modelli più rapidi ed economici ed esegue più attività in parallelo tra computer. Per modifiche complesse, modelli diversi si revisionano a vicenda e i test su un browser reale includono screenshot. Al rientro trovi tutto pronto da verificare."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "Cosa rende diversi gli agenti cloud di dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Le attività lunghe continuano nel cloud anche quando chiudi il portatile. Con dokod puoi fare tutto questo nella stessa conversazione:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Lavora direttamente sul tuo computer."
              },
              {
                "kind": "text",
                "value": " Una volta collegato il tuo computer, un agente cloud può modificarne i file finché è online, senza dover fare push del codice o caricare prima il progetto."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Passa dal tuo computer al cloud e viceversa."
              },
              {
                "kind": "text",
                "value": " Di’ «Continua sul computer cloud» e porta con te anche le modifiche Git non ancora committate; quando torni a casa puoi rientrare in locale. Il repository deve avere un remote raggiungibile e nessun conflitto di merge aperto; i file ignorati da Git restano sul posto."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Fai collaborare più agenti."
              },
              {
                "kind": "text",
                "value": " Usa i tuoi abbonamenti Claude Code e Codex: uno scrive e l’altro revisiona, tutto nella stessa conversazione."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Ritrova sempre lo stesso computer."
              },
              {
                "kind": "text",
                "value": " Quando il computer cloud si risveglia, gli strumenti installati e i file nel workspace sono ancora lì. Nel piano gratuito, i computer cloud inattivi e i loro file vengono eliminati dopo un periodo di inattività."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "Invece di spostare il tuo lavoro nel cloud, dokod porta il cloud accanto a te."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Quali vantaggi offre la separazione tra Agent e computer?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "In dokod, l’agente e i computer che eseguono il lavoro sono separati (non serve alcuna configurazione extra per combinarli): l’agente si occupa di ragionamento e coordinamento, mentre i computer conservano il codice ed eseguono le attività. Questa separazione offre diversi vantaggi:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Parli sempre con un solo assistente"
              },
              {
                "kind": "text",
                "value": ". Dietro possono lavorare insieme più Agent, più modelli e più computer. Memoria e abitudini si accumulano nel tempo, così ti capisce sempre meglio."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Configura una volta, usa su tutti i computer e mantieni l’uso dell’account ordinato"
              },
              {
                "kind": "text",
                "value": ": installazione, accesso e abbonamenti sono gestiti in un unico punto. Non devi riconfigurare ogni nuovo computer uno per uno."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Nel cloud, online 24 ore su 24"
              },
              {
                "kind": "text",
                "value": ": il tuo agente gira su un computer cloud, sempre pronto a prendere in carico il lavoro e a distribuire le attività su ogni computer che possiedi, incluso il tuo."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "In locale, con il tuo account"
              },
              {
                "kind": "text",
                "value": ": l’Agent gira sul tuo computer. Accedi sul sito ufficiale e puoi comunque sfruttare la potenza di calcolo del cloud o di altri computer."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Alloca la potenza di calcolo su richiesta"
              },
              {
                "kind": "text",
                "value": ": in base al tipo di attività e al carico di ogni computer, il lavoro viene inviato alla macchina più adatta, così più computer possono lavorare in parallelo."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Posso usare dokod solo con il mio computer locale?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Sì, senza bisogno di un computer cloud. Installa l’app desktop di dokod, accedi e collega il tuo abbonamento ai modelli: gli agenti potranno leggere e modificare file ed eseguire comandi direttamente sul tuo computer. Su Mac sono richiesti chip Apple Silicon e macOS 14 o successivo. Il computer deve restare online e attivo durante l’esecuzione delle attività."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Accedi sul sito ufficiale con il tuo account: "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex e gli altri agenti usano direttamente i tuoi abbonamenti. Non serve passare da un proxy inverso di terze parti o accedere di nuovo su ogni computer."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Virtualizzazione degli agenti tra computer inclusa: "
              },
              {
                "kind": "text",
                "value": "L’agente originale su un computer lavora direttamente su un altro, mantenendo strumenti, Skill e regole di progetto familiari, senza configurare SSH né ricostruire l’ambiente."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "Perché gli agenti lavorano meglio tra più computer con dokod rispetto ad altri prodotti?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Perché cambia l’approccio alla base. Altri prodotti usano di solito uno di questi due metodi:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Desktop remoto:"
            },
            {
              "kind": "text",
              "value": " l’agente resta vincolato a un solo computer. Cambiare ambiente significa saltare da un desktop all’altro e i file generati restano sulla macchina remota."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Inoltro dei comandi:"
            },
            {
              "kind": "text",
              "value": " con proxy SSH / CLI / MCP / RPC i comandi girano sul computer di destinazione, ma gli strumenti nativi "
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
              "value": ", il contesto del progetto, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks e lo stato nativo di sessione restano sul computer di partenza. Questo può compromettere gli strumenti nativi, aggirare le regole del progetto e ridurre la qualità del lavoro."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod sfrutta la virtualizzazione a livello di kernel del sistema operativo per far entrare l’agente direttamente nel progetto sul computer di destinazione."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Direttamente nel progetto:"
              },
              {
                "kind": "text",
                "value": " dokod disaccoppia agente, computer e strumenti a basso livello, collegando la macchina di destinazione (Linux cloud, server interno o il tuo computer) al runtime dell’agente tramite Mount Namespace e montaggi controllati per leggere, modificare ed eseguire sul posto."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Lo stesso agente nativo:"
              },
              {
                "kind": "text",
                "value": " nessuna modifica richiesta. Claude Code, ad esempio, usa i suoi strumenti integrati per leggere e modificare i file; il contesto del progetto, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " e le Skill funzionano come sempre."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Dove finiscono il mio account e il mio codice?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Il codice resta sul computer in cui si trova. Non serve spostare prima l’intero repository né avere un IP pubblico. Per gli abbonamenti come Claude Code e Codex accedi sul sito ufficiale con il tuo account, e le credenziali vengono salvate sul computer da cui accedi. Mentre un agente lavora, il contesto necessario viaggia cifrato e viene inviato al fornitore del modello che usi, e le conversazioni sono salvate in dokod."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Tunnel cifrato solo in uscita ed esecuzione diretta sull'host:"
              },
              {
                "kind": "text",
                "value": " Il tuo computer, la macchina di sviluppo interna o il server GPU avvia una connessione cifrata solo in uscita, senza SSH pubblico, porte in ingresso né modifiche al firewall. Non serve spostare l’intero repository nel cloud: gli agenti leggono, modificano ed eseguono direttamente sull’host originale, scambiando contesto e log di sessione su richiesta tramite il tunnel cifrato."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Accedi sul sito ufficiale con il tuo account:"
              },
              {
                "kind": "text",
                "value": " gli agenti locali possono usare direttamente l’abbonamento Claude Code o Codex con cui hai effettuato l’accesso su quel computer. Puoi anche virtualizzare l’agente del tuo computer locale per usarlo nel cloud o su un altro computer locale, con la stessa qualità di un agente nativo."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Usare un solo accesso su più computer è una buona pratica per il mio account?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Gli agenti supportano la virtualizzazione sia sui computer cloud sia su quelli locali. Basta accedere una sola volta con il tuo account sul sito ufficiale, da uno dei tuoi computer, perché lo stesso agente possa controllarne diversi senza dover accedere su ognuno."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Con un IP di uscita fisso, l’IP dell’agente resta invariato quando cambi computer di destinazione. Questo può ridurre le verifiche di sicurezza dovute ad accessi da luoghi diversi o a frequenti cambi di IP. Usa l’account solo per te e rispetta le condizioni di abbonamento di ciascun fornitore di IA."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Più attività insieme possono rovinare il mio codice?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Ogni attività in un progetto Git ha il proprio branch e worktree, quindi le modifiche restano separate. Se due attività modificano le stesse righe, potrebbe essere necessario risolvere un conflitto durante il merge. Se cambi modello a metà lavoro, si riparte dalla conversazione e dal codice attuali."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Isolamento dei worktree e gestione dei conflitti a livello di file: "
              },
              {
                "kind": "text",
                "value": "Per impostazione predefinita ogni attività ha il proprio branch e la propria directory di lavoro. Se serve condividere un worktree, la gestione integrata dei conflitti a livello di file di dokod consente di ripartirsi le modifiche per file e coordinarsi prima di intervenire sullo stesso file. In questo modo procedono in parallelo in sicurezza."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Passaggio di consegne tra modelli: "
              },
              {
                "kind": "text",
                "value": "La sessione dell’attività conserva la cronologia della conversazione e l’area di lavoro conserva le modifiche al codice. Puoi continuare con un altro modello o chiedere a un modello di un altro fornitore di rivedere lo stesso lavoro in corso."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Se chiedo tutto in un’unica chat, l’IA perde il filo?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod coordina le attività dalla conversazione principale e le esegue separatamente. I dettagli di richieste diverse restano nei rispettivi contesti."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "La conversazione principale coordina le attività e serve a verificarne i risultati: "
              },
              {
                "kind": "text",
                "value": "Conserva obiettivi, decisioni chiave e conclusioni finali. Dettagli del codice, tentativi e log di compilazione restano nelle singole attività."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Ogni attività ha il proprio contesto: "
              },
              {
                "kind": "text",
                "value": "L’analisi del codice, le modifiche ai file e i test si svolgono in sessioni separate in background. Alla conversazione principale arrivano solo i risultati in sintesi."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Le attività parallele restano indipendenti: "
              },
              {
                "kind": "text",
                "value": "Più richieste possono avanzare contemporaneamente, ciascuna con il proprio contesto. La conversazione principale resta snella, così puoi continuare a fare domande e verificare i risultati."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Pago già Claude Code o Codex: devo pagare di nuovo i modelli? Che cosa fa pagare dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "No. Accedi con l’abbonamento che hai già e l’uso dei modelli rientra in quello. dokod non addebita i modelli a parte. Anche collegare un computer locale e usare agenti locali è gratuito."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Per i computer e gli agenti nel cloud, il costo dipende dal tempo di utilizzo della sandbox. Viene addebitato solo il tempo in cui la sandbox esegue effettivamente delle attività."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "L’abbonamento da 15 dollari statunitensi è in genere sufficiente per il lavoro quotidiano su un computer cloud."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Il tempo di utilizzo della sandbox per i test automatizzati nel browser cloud è incluso nell’abbonamento e non comporta addebiti aggiuntivi."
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
              "value": "No. Accedi con l’abbonamento che hai già e l’uso dei modelli rientra in quello. dokod non addebita i modelli a parte. Anche collegare un computer locale e usare agenti locali è gratuito."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "I computer cloud sono fatturati in minuti macchina. Conta solo il tempo in cui usi davvero il computer, compresi gli agenti che lavorano alle tue attività. Conta anche il breve tempo in cui il computer resta acceso dopo un’attività. Il tempo in cui la piattaforma riattiva un computer per il proprio lavoro è gratuito. I computer più grandi contano più minuti, in proporzione alla memoria."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Ogni account riceve una quota gratuita una tantum di minuti macchina. Lite, Plus e Ultra, mensili o annuali, aggiungono una quota mensile."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Con un piano a pagamento, il tempo oltre la quota viene scalato dai crediti; se i crediti finiscono, il computer cloud si arresta al termine della sessione in corso, senza mai accumulare debiti. I minuti macchina gratuiti non vengono mai integrati con i crediti: una volta esauriti, il computer cloud si arresta al termine della sessione in corso e puoi continuare aggiornando il piano."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Le sessioni del browser cloud, compresi i test automatici, non contano nei minuti macchina."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Per i prezzi attuali, consulta la pagina dei prezzi su dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "dokod è open source? Posso fare self-hosting o usarlo insieme a Claude Code / Codex in locale?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "In parte. L’app web, l’app per Mac, l’SDK client e i prompt dell’assistente sono disponibili con licenza MIT. Il backend è ospitato da dokod e il suo codice non è ancora pubblico. Il solo repository pubblico quindi non basta per ospitare dokod sulla tua infrastruttura. Puoi comunque collegare direttamente la tua installazione locale di Claude Code o Codex per eseguire test e visualizzare anteprime nel cloud."
            }
          ]
        }
      ]
    }
  }
};
