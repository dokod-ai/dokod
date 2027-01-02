import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Producto y ordenadores",
    "safety": "Cuentas y seguridad",
    "tasks": "Tareas y colaboración",
    "cost": "Despliegue y precios"
  },
  "items": {
    "q13": {
      "question": "¿En qué se diferencia dokod de otros productos?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Agentes como Claude Code y Codex ya son muy capaces. dokod resuelve otro problema: cuando tienes varias tareas, varios equipos e incluso varios agentes, ¿cómo hacer que trabajen juntos para ti como un solo asistente?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Tareas en paralelo y resultados en una sola ventana"
              },
              {
                "kind": "text",
                "value": ". Deja tus ideas en un único chat. Según tus preferencias, dokod divide el trabajo en tareas en paralelo, coordina los agentes y modelos adecuados y cambia a respaldos si hace falta (o puedes indicarle exactamente qué usar). Revisa los resultados ahí mismo."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "El trabajo continúa de un ordenador a otro aunque te vayas"
              },
              {
                "kind": "text",
                "value": ". Tus equipos se reparten las tareas automáticamente según su carga. Di «Sigue en otro equipo» al salir, «vuelve a mi equipo local» al llegar a casa y «fusiona en la rama principal» al terminar: el trabajo pasa sin fricción entre la nube y tus equipos locales, incluso después de cerrar el portátil."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Tu entorno estés donde estés"
              },
              {
                "kind": "text",
                "value": ". Inicia sesión una sola vez en el sitio oficial con tu cuenta y tus agentes nativos favoritos trabajarán entre equipos al instante. Fuera de la oficina, asigna tareas y recibe resultados en Slack, Telegram, Discord o Lark, o decide por voz en la app de dokod."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Reduce costes, gana velocidad y mantén la calidad"
              },
              {
                "kind": "text",
                "value": ". Aprovecha lo mejor de cada herramienta y modelo: dokod asigna las tareas sencillas a modelos más rápidos y económicos y ejecuta varias tareas en paralelo entre equipos. En cambios complejos, distintos modelos se revisan entre sí y las pruebas en un navegador real incluyen capturas. Al volver, todo está listo para revisar."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "¿Qué hace diferentes a los agentes en la nube de dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Las tareas largas siguen ejecutándose en la nube aunque apagues tu portátil. Con dokod, además, puedes hacer todo esto en una sola conversación:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Trabaja directamente en tu equipo."
              },
              {
                "kind": "text",
                "value": " Al conectar tu equipo, un agente en la nube puede editar sus archivos mientras esté en línea, sin necesidad de subir el proyecto ni hacer push antes."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Cambia entre tu equipo y la nube."
              },
              {
                "kind": "text",
                "value": " Di «Continúa en el equipo en la nube» y llévate incluso tus cambios de Git sin confirmar; al volver a casa puedes volver a tu equipo local. El repositorio debe tener un remoto accesible y sin conflictos de fusión pendientes; los archivos ignorados por Git se quedan atrás."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Haz que los agentes colaboren."
              },
              {
                "kind": "text",
                "value": " Usa tus propias suscripciones de Claude Code y Codex para que uno escriba y otro revise dentro de la misma conversación."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Vuelve siempre al mismo equipo."
              },
              {
                "kind": "text",
                "value": " Al despertar tu equipo en la nube, las herramientas y archivos de tu espacio de trabajo siguen ahí, sin empezar de cero. En el plan gratuito, los equipos inactivos y sus archivos se eliminan pasado un tiempo."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "En lugar de mudar tu trabajo a la nube, dokod acerca la nube a tu escritorio."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "¿Qué ventajas tiene separar el Agent de los ordenadores?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "En dokod, el agente y los equipos donde se realiza el trabajo están separados (no hace falta ninguna configuración adicional para combinarlos): el agente se encarga de pensar y coordinar, mientras que los equipos guardan tu código y ejecutan las tareas. Separarlos aporta varias ventajas:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Siempre hablas con un solo asistente"
              },
              {
                "kind": "text",
                "value": ". Detrás puede haber varios Agents, varios modelos y varios ordenadores trabajando a la vez. Su memoria y tus hábitos se acumulan con el tiempo y te entiende cada vez mejor."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Configura una vez, úsalo en todos tus equipos y mantén tu cuenta más ordenada"
              },
              {
                "kind": "text",
                "value": ": La instalación, el inicio de sesión y las suscripciones se gestionan en un solo lugar. No hace falta configurar cada ordenador nuevo por separado."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "En la nube, disponible las 24 horas"
              },
              {
                "kind": "text",
                "value": ": tu agente corre en un equipo en la nube, siempre listo para recibir trabajo y repartir tareas a cada equipo que tengas, incluido el tuyo propio."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "En local, con tu propia cuenta"
              },
              {
                "kind": "text",
                "value": ": El Agent se ejecuta en tu propio ordenador. Inicias sesión en la página oficial y sigue pudiendo aprovechar la potencia de cálculo de la nube o de otros ordenadores."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Asigna la potencia de cálculo según cada necesidad"
              },
              {
                "kind": "text",
                "value": ": Según el tipo de tarea y la carga de cada ordenador, el trabajo se envía a la máquina más adecuada para que varios ordenadores trabajen a la vez."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "¿Puedo usar dokod solo con mi equipo local?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Sí, sin necesidad de equipo en la nube. Instala la app de escritorio de dokod, inicia sesión y conecta tu propia suscripción de modelos: los agentes podrán leer y editar archivos y ejecutar comandos directamente en tu equipo. En Mac se requiere chip de Apple y macOS 14 o posterior. Tu equipo debe permanecer en línea y despierto mientras corren las tareas."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Inicia sesión en la página oficial con tu propia cuenta: "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex y otros agentes usan directamente tus propias suscripciones. No hace falta usar un proxy inverso de terceros ni volver a iniciar sesión en cada ordenador."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Virtualización de agentes entre equipos incluida: "
              },
              {
                "kind": "text",
                "value": "Permite que el agente original de un equipo trabaje directamente en otro, conservando tus herramientas, Skills y reglas del proyecto sin configurar SSH ni volver a montar el entorno."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "¿Por qué los agentes trabajan mejor entre equipos con dokod que con otros productos?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Porque el enfoque de fondo es distinto. Otros productos suelen usar uno de estos dos métodos:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Escritorio remoto:"
            },
            {
              "kind": "text",
              "value": " el agente sigue atado a un solo equipo. Cambiar de entorno implica saltar entre escritorios, y los archivos creados quedan en el equipo remoto."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Reenvío de comandos:"
            },
            {
              "kind": "text",
              "value": " con intermediarios SSH / CLI / MCP / RPC, los comandos corren en el equipo destino, pero "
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
              "value": ", el contexto del proyecto, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks y el estado nativo de sesión se quedan en el equipo original. Eso puede romper herramientas nativas, saltarse reglas del proyecto y empeorar el resultado."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod usa virtualización a nivel del kernel del sistema operativo para que el agente entre directamente en el proyecto del equipo destino."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Directo en el proyecto:"
              },
              {
                "kind": "text",
                "value": " dokod desacopla agente, equipo y herramientas por debajo, conectando la máquina destino (Linux en la nube, servidor interno o tu propio equipo) al entorno del agente mediante Mount Namespaces y montajes controlados para leer, editar y ejecutar en el sitio."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "El mismo agente nativo:"
              },
              {
                "kind": "text",
                "value": " sin modificaciones. Claude Code, por ejemplo, usa sus propias herramientas para leer y editar archivos; el contexto del proyecto, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " y los Skills siguen funcionando como siempre."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "¿Adónde van mi cuenta y mi código?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Tu código se queda en el ordenador donde está. No hace falta mover antes todo el repositorio ni tener una IP pública. En suscripciones como Claude Code y Codex, inicias sesión en la página oficial con tu propia cuenta, y las credenciales se guardan en el ordenador donde inicias sesión. Mientras el agente trabaja, el contexto necesario viaja cifrado y se envía al proveedor del modelo que usas, y las conversaciones se guardan en dokod."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Túnel cifrado solo saliente y ejecución directa en el host:"
              },
              {
                "kind": "text",
                "value": " Tu propio equipo, máquina interna de desarrollo o servidor GPU inicia una conexión cifrada solo saliente, sin SSH público, puertos entrantes ni cambios de cortafuegos. No hace falta migrar el repositorio completo a la nube: los agentes leen, editan y ejecutan en el host original e intercambian el contexto y los registros necesarios bajo demanda por el túnel cifrado."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Inicia sesión en la página oficial con tu propia cuenta:"
              },
              {
                "kind": "text",
                "value": " Los agentes locales pueden usar directamente la suscripción de Claude Code o Codex con la que iniciaste sesión en ese equipo. También puedes virtualizar el agente de tu equipo local para usarlo en la nube o en otro equipo local, con el mismo resultado que un agente nativo."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "¿Es buena práctica usar un solo inicio de sesión para varios equipos?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Los agentes admiten la virtualización tanto en equipos locales como en la nube. Basta con iniciar sesión una vez con tu propia cuenta en la página oficial, en uno de tus equipos, para que el mismo agente pueda controlar varios de ellos sin iniciar sesión en cada uno."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Con una IP de salida fija, cambiar de equipo de destino no altera la IP del agente. Esto puede reducir las verificaciones de seguridad por accesos desde distintas ubicaciones o cambios frecuentes de IP. Usa tu cuenta solo tú y respeta las condiciones de suscripción de cada proveedor de IA."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "¿Varias tareas a la vez pueden estropear mi código?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cada tarea de un proyecto Git tiene su propia rama y worktree, de modo que los cambios se mantienen separados. Si dos tareas editan las mismas líneas, puede que debas resolver un conflicto al fusionar. Si cambias de modelo a mitad de camino, el trabajo continúa desde la conversación y el código actuales."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Aislamiento de worktrees y gestión de conflictos por archivo: "
              },
              {
                "kind": "text",
                "value": "Por defecto, cada tarea tiene su propia rama y su propio directorio worktree, lo que mantiene los cambios aislados. Si deben compartir un worktree, la gestión de conflictos por archivo integrada en dokod les permite repartirse las ediciones por archivo y coordinar los cambios en un mismo archivo antes de seguir. Así pueden trabajar en paralelo de forma segura."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Traspaso entre modelos: "
              },
              {
                "kind": "text",
                "value": "La sesión de la tarea conserva el historial de la conversación y el espacio de trabajo conserva los cambios de código. Puedes continuar con otro modelo o pedir a uno de otro proveedor que revise el mismo trabajo en curso."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Si lo pido todo en un solo chat, ¿la IA pierde el foco?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod coordina las tareas desde la conversación principal y las ejecuta por separado. Así, los detalles de peticiones distintas se quedan en sus respectivos contextos."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "La conversación principal coordina y permite revisar los resultados: "
              },
              {
                "kind": "text",
                "value": "Conserva tus objetivos, las decisiones clave y las conclusiones. Los detalles del código, los intentos fallidos y los registros de compilación se quedan en cada tarea."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Cada tarea tiene su propio contexto: "
              },
              {
                "kind": "text",
                "value": "Examinar el código, editar archivos y ejecutar pruebas son acciones que se realizan en sesiones de tarea independientes en segundo plano. A la conversación principal solo vuelven los resultados resumidos."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Las tareas paralelas se mantienen independientes: "
              },
              {
                "kind": "text",
                "value": "Varias peticiones pueden avanzar a la vez, cada una con su propio contexto. La conversación principal se mantiene ligera para que puedas seguir preguntando y revisando resultados."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Ya pago Claude Code o Codex, ¿tengo que volver a pagar los modelos? ¿Qué cobra dokod?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "No. Inicia sesión con tu suscripción y el uso de los modelos se descuenta de ella. dokod no te cobra los modelos aparte. Conectar un ordenador local y usar agentes locales también es gratis."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Los ordenadores y agentes en la nube se facturan según el tiempo de uso del sandbox. Solo se cobra el tiempo durante el que el sandbox está ejecutando tareas."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "La suscripción de $15 USD suele ser suficiente para el trabajo diario en un ordenador en la nube."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "El tiempo de uso del sandbox para las pruebas automatizadas en el navegador en la nube está incluido en la suscripción y no se cobra aparte."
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
              "value": "No. Inicia sesión con tu suscripción y el uso de los modelos se descuenta de ella. dokod no te cobra los modelos aparte. Conectar un ordenador local y usar agentes locales también es gratis."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Los ordenadores en la nube se facturan en minutos de máquina. Solo cuenta el tiempo en que usas realmente el ordenador, incluidos los agentes que trabajan en tus tareas. También cuenta el breve tiempo que el ordenador sigue encendido tras una tarea. El tiempo en que la plataforma despierta un ordenador para su propio trabajo es gratis. Los ordenadores más grandes cuentan más minutos, en proporción a su memoria."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Cada cuenta recibe una asignación gratuita única de minutos de máquina. Lite, Plus y Ultra, con pago mensual o anual, añaden una asignación mensual."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "En un plan de pago, el tiempo que supera la asignación se descuenta de tus créditos; si se agotan, el equipo en la nube se detiene al terminar la sesión actual y nunca quedas en deuda. Los minutos de máquina gratuitos nunca se completan con créditos: cuando se agotan, el equipo en la nube se detiene al terminar la sesión actual y puedes continuar mejorando tu plan."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Las sesiones del navegador en la nube, incluidas las pruebas automatizadas, no cuentan como minutos de máquina."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Consulta los precios actuales en la página de precios de dokod.ai."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "¿dokod es open source? ¿Se puede autoalojar o usar junto con mi Claude Code / Codex local?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "En parte. La aplicación web, la aplicación para Mac, el SDK de cliente y los prompts del asistente se publican bajo la licencia MIT. El código del backend aún no es público y dokod se encarga de alojarlo. Por eso, el repositorio público por sí solo no basta para alojar dokod en tu propia infraestructura. Puedes conectar directamente tu instalación local de Claude Code o Codex para realizar pruebas y consultar vistas previas en la nube."
            }
          ]
        }
      ]
    }
  }
};
