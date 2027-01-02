import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Produit et ordinateurs",
    "safety": "Comptes et sécurité",
    "tasks": "Tâches et collaboration",
    "cost": "Déploiement et tarifs"
  },
  "items": {
    "q13": {
      "question": "Qu’est-ce qui distingue dokod des autres produits ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Des agents comme Claude Code et Codex sont déjà très puissants. dokod résout un autre problème : quand vous avez plusieurs tâches, plusieurs ordinateurs et même plusieurs agents, comment les faire travailler ensemble pour vous comme un seul assistant ?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Des tâches en parallèle, une seule fenêtre pour tout valider"
              },
              {
                "kind": "text",
                "value": ". Déposez vos idées dans un seul chat. Selon vos préférences, dokod découpe le travail en tâches parallèles, coordonne les bons agents et modèles et bascule sur un secours si besoin (ou vous indiquez exactement quoi utiliser). Vérifiez les résultats au même endroit."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Vous partez, vos ordinateurs prennent le relais"
              },
              {
                "kind": "text",
                "value": ". Vos ordinateurs se répartissent automatiquement les tâches selon leur charge. Dites « Continue sur un autre ordinateur » en partant, « reviens sur mon poste local » en rentrant et « fusionne dans main » une fois terminé : le travail passe sans couture entre le cloud et vos machines locales, même une fois votre ordinateur fermé."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Votre environnement vous suit partout"
              },
              {
                "kind": "text",
                "value": ". Connectez-vous une seule fois sur le site officiel avec votre compte, et vos agents natifs préférés travaillent immédiatement sur plusieurs machines. En déplacement, confiez des tâches et recevez les résultats dans Slack, Telegram, Discord ou Lark, ou tranchez à la voix dans l’app dokod."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Réduire les coûts, aller plus vite et garantir la qualité"
              },
              {
                "kind": "text",
                "value": ". Tirez le meilleur de chaque outil et modèle : dokod confie les tâches simples à des modèles plus rapides et économiques et lance plusieurs tâches en parallèle sur vos ordinateurs. Pour les changements complexes, plusieurs modèles se relisent mutuellement et les tests dans un vrai navigateur incluent des captures. Tout est prêt à valider à votre retour."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "En quoi les agents cloud de dokod sont-ils différents ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Les tâches longues continuent dans le cloud même quand vous fermez votre ordinateur portable. Avec dokod, vous faites aussi tout cela dans une seule conversation :"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Travaillez directement sur votre ordinateur."
              },
              {
                "kind": "text",
                "value": " Une fois votre ordinateur connecté, un agent cloud peut y modifier vos fichiers tant qu’il est en ligne, sans pousser votre code ni téléverser le projet."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Basculez entre votre ordinateur et le cloud."
              },
              {
                "kind": "text",
                "value": " Dites « Continue sur l’ordinateur cloud » pour emporter vos modifications Git non validées, puis revenez sur votre ordinateur local en rentrant. Le dépôt doit avoir un distant accessible sans conflit de fusion en cours ; les fichiers ignorés par Git restent sur place."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Faire collaborer plusieurs agents."
              },
              {
                "kind": "text",
                "value": " Utilisez vos propres abonnements Claude Code et Codex : l’un rédige, l’autre relit, le tout dans la même conversation."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Retrouver toujours le même ordinateur."
              },
              {
                "kind": "text",
                "value": " Quand votre ordinateur cloud sort de veille, vos outils et fichiers restent dans votre espace de travail. Avec l’offre gratuite, les ordinateurs cloud inactifs et leurs fichiers sont supprimés après un délai d’inactivité."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "Au lieu de déplacer votre travail dans le cloud, dokod met le cloud à portée de main."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Quels sont les avantages de séparer l’Agent des ordinateurs ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Dans dokod, l’agent et les ordinateurs qui exécutent le travail sont séparés (aucune configuration supplémentaire n’est nécessaire pour les combiner) : l’agent gère la réflexion et l’orchestration, tandis que les ordinateurs stockent votre code et exécutent les tâches. Cette séparation offre plusieurs avantages :"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Vous ne parlez jamais qu’à un seul assistant"
              },
              {
                "kind": "text",
                "value": ". Derrière lui, plusieurs Agents, plusieurs modèles et plusieurs ordinateurs peuvent travailler en même temps. Sa mémoire et vos habitudes s’enrichissent en continu, et il vous comprend de mieux en mieux."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Configurez une fois, utilisez sur chaque ordinateur et gardez un usage de compte ordonné"
              },
              {
                "kind": "text",
                "value": " : l’installation, la connexion et les abonnements sont gérés à un seul endroit. Plus besoin de reconfigurer chaque nouvel ordinateur."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Dans le cloud, en ligne 24 h/24"
              },
              {
                "kind": "text",
                "value": " : votre agent tourne sur un ordinateur cloud, prêt à prendre le relais à tout moment et à répartir les tâches vers toutes vos machines, y compris la vôtre."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "En local, avec votre propre compte"
              },
              {
                "kind": "text",
                "value": " : l’Agent tourne sur votre propre ordinateur. Vous vous connectez sur le site officiel, et il peut toujours mobiliser la puissance de calcul du cloud ou d’autres ordinateurs."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Répartir la puissance de calcul à la demande"
              },
              {
                "kind": "text",
                "value": " : selon le type de tâche et la charge de chaque ordinateur, le travail est confié à la machine la plus adaptée, permettant à plusieurs ordinateurs de travailler en parallèle."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Puis-je utiliser dokod uniquement avec mon ordinateur local ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Oui, sans ordinateur cloud. Installez l’app de bureau dokod, connectez-vous et liez votre propre abonnement de modèles : les agents peuvent lire et modifier des fichiers et exécuter des commandes directement sur votre ordinateur. Sur Mac, une puce Apple Silicon et macOS 14 ou ultérieur sont requis. Votre ordinateur doit rester en ligne et éveillé pendant les tâches."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Connexion sur le site officiel, avec votre propre compte : "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex et les autres agents utilisent directement vos propres abonnements. Vous n’avez ni à utiliser un proxy inverse tiers, ni à vous reconnecter sur chaque ordinateur."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Virtualisation d’agents inter-ordinateurs incluse : "
              },
              {
                "kind": "text",
                "value": "L’agent d’origine sur un ordinateur travaille directement sur un autre, en conservant vos outils, vos Skills et les règles du projet, sans configurer SSH ni reconstruire l’environnement."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "Pourquoi les agents travaillent-ils mieux entre ordinateurs avec dokod qu’avec d’autres produits ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Parce que l’approche sous-jacente est différente. Les autres produits s’appuient généralement sur deux méthodes :"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Bureau à distance :"
            },
            {
              "kind": "text",
              "value": " l’agent reste cantonné à une seule machine. Changer d’environnement oblige à jongler entre bureaux, et les fichiers produits restent sur la machine distante."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Transfert de commandes :"
            },
            {
              "kind": "text",
              "value": " avec des proxys SSH / CLI / MCP / RPC, les commandes s’exécutent sur la machine cible, mais les outils natifs "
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
              "value": ", le contexte du projet, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", les Skills, les Hooks et l’état natif de session restent sur la machine d’origine. Cela peut casser les outils natifs, contourner les règles du projet et dégrader le résultat."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod s’appuie sur la virtualisation au niveau du noyau du système pour faire entrer l’agent directement dans le projet de la machine cible."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Directement dans le projet :"
              },
              {
                "kind": "text",
                "value": " dokod découple agent, ordinateur et outils en profondeur, reliant la machine cible (Linux cloud, serveur interne ou votre propre ordinateur) au runtime de l’agent via des Mount Namespaces et des montages contrôlés, pour lire, éditer et exécuter sur place."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Le même agent natif :"
              },
              {
                "kind": "text",
                "value": " aucune modification nécessaire. Claude Code, par exemple, utilise ses outils intégrés pour lire et modifier les fichiers ; le contexte projet, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " et les Skills fonctionnent comme d’habitude."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Où vont mon compte et mon code ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Votre code reste sur l’ordinateur où il se trouve. Pas besoin de déplacer tout le dépôt au préalable ni d’avoir une IP publique. Pour vos abonnements, comme Claude Code et Codex, vous vous connectez sur le site officiel avec votre propre compte, et vos identifiants sont enregistrés sur l’ordinateur où vous vous connectez. Pendant qu’un agent travaille, le contexte nécessaire est chiffré en transit et envoyé au fournisseur du modèle que vous utilisez, et vos conversations sont conservées dans dokod."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Tunnel chiffré sortant uniquement, exécution directe sur l'hôte :"
              },
              {
                "kind": "text",
                "value": " Votre propre ordinateur, serveur interne ou machine GPU ouvre une connexion chiffrée uniquement sortante, sans SSH public, port entrant ni règle pare-feu à modifier. Pas besoin de migrer tout le dépôt : les agents lisent, modifient et exécutent sur place, en transférant le contexte et les journaux nécessaires à la demande par le tunnel chiffré."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Connexion sur le site officiel, avec votre propre compte :"
              },
              {
                "kind": "text",
                "value": " les agents locaux peuvent utiliser directement l’abonnement Claude Code ou Codex auquel vous êtes connecté sur cet ordinateur. Vous pouvez aussi virtualiser l’agent de votre ordinateur local pour l’utiliser dans le cloud ou sur un autre ordinateur local, avec le même résultat qu’un agent natif."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Utiliser une seule connexion sur plusieurs ordinateurs est-il une bonne pratique pour mon compte ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Les agents prennent en charge la virtualisation aussi bien sur les ordinateurs cloud que sur les ordinateurs locaux. Sur l’un de vos ordinateurs, connectez-vous une seule fois à votre propre compte sur le site officiel : le même agent peut alors en contrôler plusieurs, sans vous connecter sur chacun."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Avec une IP de sortie fixe, l’agent conserve la même adresse IP lorsque vous changez d’ordinateur cible. Cela peut limiter les contrôles de sécurité liés aux changements de lieu ou aux changements fréquents d’IP. Réservez votre compte à votre usage personnel et respectez les conditions d’abonnement de chaque fournisseur d’IA."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Plusieurs tâches en parallèle risquent-elles d’abîmer mon code ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Chaque tâche d’un projet Git dispose de sa propre branche et de son propre worktree, ce qui garde les modifications isolées. Si deux tâches modifient les mêmes lignes, un conflit peut toutefois survenir lors de la fusion. Si vous changez de modèle en cours de route, le travail continue à partir de la conversation et du code en cours."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Isolation des arbres de travail et gestion des conflits par fichier : "
              },
              {
                "kind": "text",
                "value": "Chaque tâche dispose par défaut de sa propre branche et de son propre répertoire de travail. Si des tâches partagent un arbre de travail, la gestion intégrée des conflits par fichier de dokod leur permet de se répartir les fichiers et de coordonner les modifications d’un même fichier avant de poursuivre. Elles peuvent ainsi travailler en parallèle en toute sécurité."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Passage de relais entre modèles : "
              },
              {
                "kind": "text",
                "value": "La session de la tâche conserve l’historique de la conversation, et l’espace de travail conserve les modifications du code. Vous pouvez poursuivre avec un autre modèle ou demander à un modèle d’un autre fournisseur d’examiner le même travail en cours."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Si je demande tout dans un seul chat, l’IA perd-elle le fil ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod coordonne les tâches depuis la conversation principale et les exécute séparément. Les détails de chaque demande restent ainsi dans leur propre contexte."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "La conversation principale sert à répartir les tâches et à valider les résultats : "
              },
              {
                "kind": "text",
                "value": "Elle conserve vos objectifs, les décisions clés et les conclusions. Les détails du code, les essais et les journaux de compilation restent dans les tâches."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Chaque tâche a son propre contexte : "
              },
              {
                "kind": "text",
                "value": "L’examen du code, les modifications de fichiers et les tests se déroulent dans des sessions distinctes en arrière-plan. Seuls des résultats synthétiques reviennent dans la conversation principale."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Les tâches parallèles restent indépendantes : "
              },
              {
                "kind": "text",
                "value": "Plusieurs demandes peuvent avancer en même temps, chacune avec son propre contexte. La conversation principale reste légère pour vous permettre de continuer à poser des questions et à examiner les résultats."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Je paie déjà Claude Code ou Codex, dois-je repayer les modèles ? Que facture dokod ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Non. Connectez-vous avec votre abonnement, l’usage des modèles y est décompté. dokod ne facture pas les modèles en plus. Connecter un ordinateur local et utiliser des agents locaux est aussi gratuit."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Pour les ordinateurs et les agents dans le cloud, la facturation dépend du temps d’utilisation du bac à sable. Seul le temps pendant lequel le bac à sable exécute effectivement des tâches est facturé."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "L’abonnement à 15 dollars américains suffit généralement pour travailler au quotidien sur un ordinateur cloud."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Le temps d’utilisation du bac à sable pour les tests automatisés dans le navigateur cloud est inclus dans l’abonnement et ne fait l’objet d’aucun supplément."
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
              "value": "Non. Connectez-vous avec votre abonnement, l’usage des modèles y est décompté. dokod ne facture pas les modèles en plus. Connecter un ordinateur local et utiliser des agents locaux est aussi gratuit."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Les ordinateurs cloud sont facturés en minutes machine. Seul compte le temps où vous utilisez réellement l’ordinateur, y compris lorsque des agents travaillent sur vos tâches. Le court moment où l’ordinateur reste allumé après une tâche compte aussi. Le temps où la plateforme réveille un ordinateur pour son propre travail est gratuit. Les ordinateurs plus puissants comptent plus de minutes, proportionnellement à leur mémoire."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Chaque compte reçoit une allocation gratuite unique de minutes machine. Lite, Plus et Ultra, en mensuel ou en annuel, ajoutent une allocation mensuelle."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Avec un plan payant, le temps au-delà de l’allocation est déduit de vos crédits ; s’ils sont épuisés, l’ordinateur cloud s’arrête à la fin de la session en cours, sans jamais créer de dette. Les minutes machine gratuites ne sont jamais complétées par des crédits : une fois épuisées, l’ordinateur cloud s’arrête à la fin de la session en cours, et passer à un plan supérieur permet de continuer."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Les sessions du navigateur cloud, y compris les tests automatisés, ne comptent pas dans les minutes machine."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Pour les prix actuels, consultez la page de tarifs de dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "dokod est-il open source ? Peut-on l'auto-héberger ou l'utiliser avec un Claude Code / Codex local ?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "En partie. L’application web, l’application Mac, le SDK client et les prompts de l’assistant sont disponibles sous licence MIT. Le backend est hébergé par dokod et son code n’est pas encore public. Le dépôt public seul ne suffit donc pas pour héberger dokod vous-même. Vous pouvez toutefois connecter directement votre installation locale de Claude Code ou de Codex pour lancer des tests et afficher des aperçus dans le cloud."
            }
          ]
        }
      ]
    }
  }
};
