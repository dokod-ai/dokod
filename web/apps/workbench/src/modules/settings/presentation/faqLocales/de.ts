import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Produkt und Computer",
    "safety": "Konten und Sicherheit",
    "tasks": "Aufgaben und Teamarbeit",
    "cost": "Hosting und Preise"
  },
  "items": {
    "q13": {
      "question": "Was unterscheidet dokod von anderen Produkten?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agenten wie Claude Code und Codex sind bereits sehr leistungsfähig. dokod löst ein anderes Problem: Wenn du mehrere Aufgaben, mehrere Computer und sogar mehrere Agenten hast – wie arbeiten sie für dich wie ein einziger Assistent zusammen?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Parallel arbeiten lassen, alles in einem Fenster prüfen"
              },
              {
                "kind": "text",
                "value": ". Gib deine Ideen einfach in einen Chat ein. Nach deinen Vorgaben zerlegt dokod die Arbeit in parallele Aufgaben, koordiniert die passenden Agenten und Modelle und wechselt bei Bedarf auf Backups (oder du gibst genau vor, was laufen soll). Ergebnisse prüfst du direkt dort."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Geh los, die Arbeit läuft auf deinen Rechnern weiter"
              },
              {
                "kind": "text",
                "value": ". Deine Computer teilen Aufgaben automatisch nach Auslastung auf. Sag unterwegs „Auf einem anderen Computer weitermachen“, zu Hause „Zurück auf meinen lokalen Rechner“ und zum Schluss „In den Main-Branch mergen“ – die Arbeit geht nahtlos zwischen Cloud und lokalen Rechnern weiter, auch wenn du deinen Laptop zuklappst."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Überall deine gewohnte Umgebung"
              },
              {
                "kind": "text",
                "value": ". Melde dich einmal auf der offiziellen Seite mit deinem eigenen Konto an, und deine bevorzugten nativen Agenten arbeiten sofort rechnerübergreifend. Unterwegs vergibst du Aufgaben und erhältst Ergebnisse über Slack, Telegram, Discord oder Lark – oder entscheidest per Sprache in der dokod-App."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Kosten senken, schneller liefern, Qualität sichern"
              },
              {
                "kind": "text",
                "value": ". Setze jedes Tool und Modell optimal ein: Einfache Aufgaben gibt dokod an schnellere, günstigere Modelle und lässt Aufgaben parallel auf mehreren Computern laufen. Bei komplexen Änderungen prüfen sich verschiedene Modelle gegenseitig, und Tests im echten Browser liefern Screenshots. Wenn du zurückkommst, liegt alles zur Abnahme bereit."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "Was macht die Cloud-Agenten von dokod anders?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Längere Aufgaben laufen in der Cloud weiter, selbst wenn du deinen Laptop zuklappst. Mit dokod erledigst du all das zudem in einer einzigen Unterhaltung:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Direkt auf deinem Computer arbeiten."
              },
              {
                "kind": "text",
                "value": " Sobald dein Computer verbunden und online ist, können Cloud-Agenten Dateien direkt darauf bearbeiten – ohne vorher Code zu pushen oder das Projekt hochzuladen."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Zwischen deinem Computer und der Cloud wechseln."
              },
              {
                "kind": "text",
                "value": " Sag einfach „Auf dem Cloud-Computer weitermachen“ und nimm deine noch nicht committeten Git-Änderungen mit. Zu Hause wechselst du wieder zurück. Das Repository braucht ein erreichbares Remote und darf keine ungelösten Merge-Konflikte enthalten; von Git ignorierte Dateien bleiben zurück."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Agenten zusammenbringen."
              },
              {
                "kind": "text",
                "value": " Nutze deine eigenen Abos für Claude Code und Codex: Lass den einen programmieren und den anderen prüfen – alles im selben Chat."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Immer zurück zum selben Computer."
              },
              {
                "kind": "text",
                "value": " Wenn dein Cloud-Computer aus dem Ruhezustand aufwacht, sind alle installierten Tools und Dateien im Workspace noch da. Im kostenlosen Tarif werden ungenutzte Cloud-Computer nach einer Inaktivitätsfrist samt Dateien gelöscht."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "Statt deine Arbeit in die Cloud zu verlagern, bringt dokod die Cloud direkt zu dir."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Welche Vorteile hat die Trennung von Agent und Computern?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "In dokod sind der Agent und die Computer, auf denen die Arbeit läuft, voneinander getrennt (für die Kombination ist keine zusätzliche Einrichtung nötig): Der Agent übernimmt Denken und Koordination, während die Computer deinen Code speichern und Aufgaben ausführen. Das bringt mehrere Vorteile:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Du sprichst immer nur mit einem Assistenten"
              },
              {
                "kind": "text",
                "value": ". Dahinter können mehrere Agents, mehrere Modelle und mehrere Computer gleichzeitig arbeiten. Erinnerungen und Gewohnheiten sammeln sich kontinuierlich an, sodass er dich mit jeder Nutzung besser versteht."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Einmal einrichten, auf allen Computern nutzen und Konten geordnet verwenden"
              },
              {
                "kind": "text",
                "value": ": Installation, Anmeldung und Abos werden an einer einzigen Stelle verwaltet. Neue Computer müssen nicht einzeln konfiguriert werden."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "In der Cloud rund um die Uhr online"
              },
              {
                "kind": "text",
                "value": ": Dein Agent läuft auf einem Cloud-Computer, ist jederzeit einsatzbereit und verteilt Aufgaben an jeden deiner Rechner – einschließlich deines eigenen Computers."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Lokal betrieben, mit deinem eigenen Konto"
              },
              {
                "kind": "text",
                "value": ": Der Agent läuft auf deinem eigenen Computer. Du meldest dich auf der offiziellen Seite an und kannst trotzdem die Rechenleistung der Cloud oder anderer Computer nutzen."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Rechenleistung nach Bedarf verteilen"
              },
              {
                "kind": "text",
                "value": ": Je nach Aufgabentyp und Auslastung der einzelnen Computer werden Aufgaben an die jeweils beste Maschine geschickt, sodass mehrere Computer gleichzeitig arbeiten können."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Kann ich dokod auch nur mit meinem lokalen Computer nutzen?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Ja, ganz ohne Cloud-Computer. Installiere die dokod-Desktop-App, melde dich an und nutze dein eigenes Modell-Abo – dann können Agenten direkt auf deinem Computer Dateien lesen, bearbeiten und Befehle ausführen. Auf einem Mac sind Apple Silicon und macOS 14 oder neuer erforderlich. Während der Nutzung muss dein Computer online bleiben und darf nicht in den Ruhezustand gehen."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Anmeldung auf der offiziellen Seite mit deinem eigenen Konto: "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex und andere Agents nutzen direkt deine eigenen Abos. Du musst keinen Reverse-Proxy eines Drittanbieters verwenden und dich nicht auf jedem Computer erneut anmelden."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Computerübergreifende Agent-Virtualisierung inklusive: "
              },
              {
                "kind": "text",
                "value": "Der originale Agent auf einem Computer arbeitet direkt auf einem anderen weiter – mit deinen vertrauten Tools, Skills und Projektregeln, ohne SSH-Einrichtung oder erneutes Aufsetzen der Umgebung."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "Warum arbeiten Agenten mit dokod über mehrere Computer hinweg besser als bei anderen Produkten?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Weil der Ansatz im Unterbau ein anderer ist. Andere Produkte nutzen meist einen von zwei Wegen:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Remote-Desktop:"
            },
            {
              "kind": "text",
              "value": " Der Agent bleibt auf einen Computer beschränkt. Um die Umgebung zu wechseln, musst du zwischen Desktops hin- und herspringen, und erstellte Dateien bleiben auf dem entfernten Rechner."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Befehlsweiterleitung:"
            },
            {
              "kind": "text",
              "value": " Über SSH-, CLI-, MCP- oder RPC-Wrapper laufen Befehle zwar auf dem Zielrechner, aber native Tools wie "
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
              "value": ", der Projektkontext, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks und der native Sitzungszustand bleiben auf dem ursprünglichen Computer. Das kann native Tools aushebeln, Projektregeln umgehen und die Qualität mindern."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod setzt auf Virtualisierung auf Betriebssystem-Kernelebene, sodass der Agent direkt im Projekt auf dem Zielcomputer arbeitet."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Direkt im Projekt:"
              },
              {
                "kind": "text",
                "value": " dokod entkoppelt Agent, Computer und Tools im Unterbau und bindet den Zielrechner (Cloud-Linux, internen Server oder deinen eigenen Computer) über Mount-Namespaces und kontrollierte Mounts in die Agenten-Laufzeit ein, sodass er wie lokal liest, bearbeitet und ausführt."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Derselbe native Agent:"
              },
              {
                "kind": "text",
                "value": " Keine Anpassungen nötig. Claude Code etwa nutzt seine eigenen Werkzeuge zum Lesen und Bearbeiten von Dateien; Projektkontext, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " und Skills funktionieren wie gewohnt weiter."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Wohin gehen mein Konto und mein Code?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Dein Code bleibt auf dem Computer, auf dem er liegt. Du musst weder vorher das ganze Repository umziehen noch eine öffentliche IP haben. Bei Abos wie Claude Code und Codex meldest du dich auf der offiziellen Seite mit deinem eigenen Konto an. Die Zugangsdaten werden auf dem Computer gespeichert, auf dem du dich anmeldest. Während ein Agent arbeitet, wird der nötige Kontext verschlüsselt übertragen und an den Anbieter deines Modells gesendet. Deine Gespräche werden in dokod gespeichert."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Ausgehender verschlüsselter Tunnel, direkte Ausführung auf dem Host:"
              },
              {
                "kind": "text",
                "value": " Dein eigener Computer, interner Dev-Rechner oder GPU-Host baut eine rein ausgehende verschlüsselte Verbindung auf – ohne öffentliches SSH, eingehende Ports oder Firewall-Änderungen. Du musst kein komplettes Repository vorab in die Cloud verschieben; Agents lesen, bearbeiten und testen direkt auf dem vorhandenen Rechner und tauschen benötigten Kontext und Sitzungsdaten bei Bedarf über den verschlüsselten Tunnel aus."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Anmeldung auf der offiziellen Seite mit deinem eigenen Konto:"
              },
              {
                "kind": "text",
                "value": " Lokale Agents können direkt das Claude-Code- oder Codex-Abo nutzen, mit dem du auf diesem Rechner angemeldet bist. Du kannst den Agent auf deinem lokalen Rechner auch virtualisieren und ihn in der Cloud oder auf einem anderen lokalen Rechner nutzen – mit genau derselben Qualität wie ein nativer Agent."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Ist eine einzige Anmeldung für mehrere Computer im Sinne guter Kontonutzung?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agents auf Cloud-Computern und lokalen Computern unterstützen die Virtualisierung. Melde dich auf einem deiner Computer einmal auf der offiziellen Seite mit deinem eigenen Konto an. Dann kann derselbe Agent mehrere deiner Computer steuern, ohne dass du dich auf jedem einzeln anmelden musst."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bei festem Internetzugang behält der Agent beim Wechsel des Zielrechners dieselbe öffentliche IP-Adresse. So können Sicherheitsprüfungen wegen wechselnder Standorte oder häufiger IP-Wechsel seltener auftreten. Nutze dein Konto nur selbst und beachte die Abo-Bedingungen des jeweiligen KI-Anbieters."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Bringen parallele Aufgaben meinen Code durcheinander?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Jede Aufgabe in einem Git-Projekt erhält einen eigenen Branch und ein eigenes Worktree, sodass Änderungen getrennt bleiben. Wenn zwei Aufgaben dieselben Zeilen ändern, musst du beim Zusammenführen möglicherweise einen Konflikt lösen. Wenn du zwischendurch das Modell wechselst, geht die Arbeit nahtlos mit dem aktuellen Gespräch und Code weiter."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Worktree-Isolierung und Konfliktbehandlung auf Dateiebene: "
              },
              {
                "kind": "text",
                "value": "Jede Aufgabe erhält standardmäßig einen eigenen Branch und ein eigenes Worktree-Verzeichnis. Teilen sich Aufgaben einen Worktree, ermöglicht dokods integrierte Konfliktbehandlung auf Dateiebene, Änderungen nach Dateien aufzuteilen und Änderungen an derselben Datei vor dem Weitermachen abzustimmen. So können sie sicher parallel laufen."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Übergabe zwischen Modellen: "
              },
              {
                "kind": "text",
                "value": "Die Aufgabensitzung hält den Gesprächsverlauf fest, der Arbeitsbereich die Codeänderungen. Du kannst mit einem anderen Modell weiterarbeiten oder ein Modell eines anderen Anbieters denselben Zwischenstand prüfen lassen."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Verliert die KI den Fokus, wenn ich alles in einem Chat anfrage?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod koordiniert getrennte Aufgaben über das Hauptgespräch. So bleiben die Details verschiedener Anfragen in ihrem jeweiligen Kontext."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Das Hauptgespräch koordiniert und nimmt Ergebnisse ab: "
              },
              {
                "kind": "text",
                "value": "Es hält deine Ziele, wichtige Entscheidungen und abschließende Ergebnisse fest. Quellcodedetails, Fehlversuche und Build-Protokolle bleiben bei der jeweiligen Aufgabe."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Jede Aufgabe hat ihren eigenen Kontext: "
              },
              {
                "kind": "text",
                "value": "Codeanalyse, Dateiänderungen und Tests laufen in separaten Aufgabensitzungen im Hintergrund. Nur die zusammengefassten Ergebnisse gehen an das Hauptgespräch zurück."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Parallele Aufgaben bleiben unabhängig: "
              },
              {
                "kind": "text",
                "value": "Mehrere Anfragen können gleichzeitig bearbeitet werden, jede mit ihrem eigenen Kontext. Das Hauptgespräch bleibt übersichtlich, damit du weiter nachfragen und Ergebnisse prüfen kannst."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Ich zahle schon für Claude Code oder Codex. Muss ich Modelle noch einmal bezahlen? Was kostet dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Nein. Melde dich mit deinem vorhandenen Abo an, dann läuft die Modellnutzung darüber. dokod berechnet Modelle nicht zusätzlich. Auch das Verbinden eines lokalen Computers und lokale Agents sind kostenlos."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bei Cloud-Computern und Cloud-Agents richtet sich der Preis nach der Sandbox-Laufzeit. Dabei zählt nur die Zeit, in der die Sandbox tatsächlich Aufgaben ausführt."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Die Mitgliedschaft für 15 US-Dollar reicht in der Regel für die tägliche Arbeit an einem Cloud-Computer aus."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Die Sandbox-Laufzeit für automatisierte Tests im Cloud-Browser ist in der Mitgliedschaft enthalten und wird nicht gesondert berechnet."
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
              "value": "Nein. Melde dich mit deinem vorhandenen Abo an, dann läuft die Modellnutzung darüber. dokod berechnet Modelle nicht zusätzlich. Auch das Verbinden eines lokalen Computers und lokale Agents sind kostenlos."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cloud-Computer werden in Maschinenminuten abgerechnet. Es zählt nur die Zeit, in der du den Computer tatsächlich nutzt, einschließlich Agents, die an deinen Aufgaben arbeiten. Auch die kurze Zeit, die ein Computer nach einer Aufgabe anbleibt, zählt mit. Zeit, in der die Plattform einen Computer für eigene Arbeit weckt, ist kostenlos. Größere Computer zählen mehr Minuten, im Verhältnis zu ihrem Arbeitsspeicher."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Jedes Konto erhält einmalig ein kostenloses Kontingent an Maschinenminuten. Lite, Plus und Ultra, monatlich oder jährlich, fügen ein monatliches Kontingent hinzu."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "In einem bezahlten Plan wird Zeit über das Kontingent hinaus von deinen Credits abgezogen; sind die Credits aufgebraucht, stoppt der Cloud-Computer am Ende der aktuellen Sitzung, Schulden entstehen nie. Kostenlose Maschinenminuten werden nie aus Credits aufgefüllt: Sind sie aufgebraucht, stoppt der Cloud-Computer am Ende der aktuellen Sitzung, und mit einem Upgrade geht es weiter."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cloud-Browser-Sitzungen, auch automatisierte Tests, zählen nicht zu den Maschinenminuten."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Aktuelle Preise findest du auf der Preisseite von dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "Ist dokod Open Source? Lässt es sich selbst hosten oder zusammen mit lokalem Claude Code / Codex nutzen?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Teilweise. Die Web-App, die Mac-App, das Client-SDK und die Prompts des Assistenten stehen unter der MIT-Lizenz. Das Backend wird von dokod gehostet und ist bisher nicht quelloffen. Mit dem öffentlichen Repository allein kannst du dokod daher noch nicht selbst hosten. Du kannst aber deine lokale Installation von Claude Code oder Codex direkt mit dokod verbinden, um Tests und Vorschauen in der Cloud zu nutzen."
            }
          ]
        }
      ]
    }
  }
};
