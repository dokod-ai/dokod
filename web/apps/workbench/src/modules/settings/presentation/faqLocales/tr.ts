import type { SettingsFaqLocale } from "../settingsFaqData";

export const faqCopy: SettingsFaqLocale = {
  "titles": {
    "product": "Ürün ve bilgisayarlar",
    "safety": "Hesaplar ve güvenlik",
    "tasks": "Görevler ve iş birliği",
    "cost": "Kurulum ve ücretler"
  },
  "items": {
    "q13": {
      "question": "dokod’un diğer ürünlerden farkı nedir?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Claude Code ve Codex gibi ajanlar zaten çok yetenekli. dokod farklı bir sorunu çözüyor: birden fazla göreviniz, birden fazla bilgisayarınız ve hatta birden fazla ajanınız olduğunda, hepsinin sizin için tek bir asistan gibi birlikte çalışmasını nasıl sağlarsınız?"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Tek pencerede paralel çalışma, siz sadece sonuçları onaylayın"
              },
              {
                "kind": "text",
                "value": ". Fikirlerinizi tek bir sohbete bırakın. dokod tercihlerinize göre işi paralel görevlere böler, doğru ajan ve modelleri koordine eder ve gerektiğinde yedeğe geçer (veya tam olarak ne kullanılacağını siz söylersiniz). Sonuçları aynı yerden inceleyin."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Siz çıkınca iş durmaz, bilgisayarlar birbirinden devralır"
              },
              {
                "kind": "text",
                "value": ". Bilgisayarlarınız yoğunluğa göre görevleri otomatik paylaşır. Çıkarken “Başka bilgisayarda devam et”, eve dönünce “yerel bilgisayarıma geç”, bitince “main dalına birleştir” deyin — dizüstünüzü kapatsanız bile iş bulut ile yerel bilgisayarlarınız arasında kesintisiz devredilir."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Siz neredeyseniz çalışma ortamınız da orada"
              },
              {
                "kind": "text",
                "value": ". Resmi sitede kendi hesabınızla bir kez oturum açın; sevdiğiniz yerel ajanlar kutudan çıktığı gibi tüm bilgisayarlarınızda çalışır. Yoldayken Slack, Telegram, Discord veya Lark üzerinden görev verip sonuç alın ya da dokod uygulamasında sesle karar verin."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Maliyeti düşürün, hız kazanın, kaliteyi koruyun"
              },
              {
                "kind": "text",
                "value": ". Her aracı ve modeli en iyi olduğu işte kullanın: dokod basit görevleri daha hızlı ve düşük maliyetli modellere verir, işleri bilgisayarlar arasında paralel yürütür. Karmaşık değişikliklerde farklı modeller birbirini gözden geçirir, gerçek tarayıcı testleri ekran görüntüsüyle gelir. Döndüğünüzde her şey onaya hazırdır."
              }
            ]
          ]
        }
      ]
    },
    "q16": {
      "question": "dokod’un bulut ajanlarını farklı kılan ne?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Uzun görevler dizüstü bilgisayarınızı kapatsanız bile bulutta çalışmaya devam eder. Üstelik dokod ile bunların hepsini tek bir sohbette yapabilirsiniz:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Doğrudan bilgisayarınızda çalışır."
              },
              {
                "kind": "text",
                "value": " Bilgisayarınızı bağladıktan sonra çevrimiçi olduğu sürece bulut ajanı dosyaları doğrudan orada düzenler; kodu push etmeniz veya projeyi yüklemeniz gerekmez."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Bilgisayarınız ile bulut arasında geçiş yapın."
              },
              {
                "kind": "text",
                "value": " “Bulut bilgisayarda devam et” dediğinizde commit edilmemiş Git değişiklikleriniz de birlikte taşınır; eve dönünce yerelde devam edebilirsiniz. Deponun erişilebilir bir remote’u olmalı ve çözülmemiş birleştirme çakışması bulunmamalıdır; Git’in yok saydığı dosyalar taşınmaz."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Ajanları bir araya getirir."
              },
              {
                "kind": "text",
                "value": " Kendi Claude Code ve Codex aboneliklerinizi kullanın: aynı sohbette biri yazsın, diğeri inceleyip kontrol etsin."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Her seferinde aynı bilgisayara dönün."
              },
              {
                "kind": "text",
                "value": " Bulut bilgisayarınız uykudan uyandığında çalışma alanındaki araçlarınız ve dosyalarınız yerli yerindedir. Ücretsiz planda belirli bir süre kullanılmayan bulut bilgisayarlar ve içindeki dosyalar silinir."
              }
            ]
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "İşinizi buluta taşımak yerine, bulutu elinizin altına getirir."
            }
          ]
        }
      ]
    },
    "q14": {
      "question": "Agent ile bilgisayarları ayırmanın faydaları nelerdir?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod’da ajan ile işi yapan bilgisayarlar birbirinden ayrıdır (bunları bir araya getirmek için ek kurulum gerekmez): ajan düşünme ve koordinasyonu üstlenir, bilgisayarlar ise kodunuzu saklar ve görevleri çalıştırır. Bu ayrımın birkaç avantajı vardır:"
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Her zaman tek bir asistanla konuşursunuz"
              },
              {
                "kind": "text",
                "value": ". Arkasında birden çok Agent, model ve bilgisayar aynı anda çalışabilir. Belleği ve alışkanlıklarınız zamanla birikir, kullandıkça sizi daha iyi tanır."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Bir kez kurun, tüm bilgisayarlarda kullanın ve hesap kullanımını düzenli tutun"
              },
              {
                "kind": "text",
                "value": ": Kurulum, oturum açma ve abonelikler tek bir yerden yönetilir. Yeni bilgisayar eklediğinizde tek tek yapılandırmanız gerekmez."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Bulutta çalışır, 7/24 çevrimiçi kalır"
              },
              {
                "kind": "text",
                "value": ": Ajanınız bulut bilgisayarda çalışır, her an iş almaya hazırdır ve kendi bilgisayarınız dâhil sahip olduğunuz her bilgisayara görev dağıtır."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Yerelde, kendi hesabınızla"
              },
              {
                "kind": "text",
                "value": ": Agent kendi bilgisayarınızda çalışır. Resmî sayfada oturum açarsınız; buluttaki veya diğer bilgisayarlarınızdaki işlem gücünden yine yararlanabilirsiniz."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "İşlem gücünü ihtiyaca göre dağıtın"
              },
              {
                "kind": "text",
                "value": ": Görev türüne ve her bilgisayarın yüküne göre işi en uygun makineye yönlendirir, birden fazla bilgisayar aynı anda çalışır."
              }
            ]
          ]
        }
      ]
    },
    "q11": {
      "question": "Sadece yerel bilgisayarımla kullanabilir miyim?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Evet, bulut bilgisayar gerekmez. Bilgisayarınıza dokod masaüstü uygulamasını kurup giriş yapın ve kendi model aboneliğinizi bağlayın; ajanlar doğrudan bilgisayarınızda dosya okuyup düzenleyebilir ve komut çalıştırabilir. Mac için Apple Silicon ve macOS 14 veya üzeri gerekir. Görevler çalışırken bilgisayarınızın çevrimiçi ve uyanık kalması gerekir."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Resmî sayfada kendi hesabınızla oturum açın: "
              },
              {
                "kind": "text",
                "value": "Claude Code, Codex ve diğer ajanlar doğrudan kendi aboneliklerinizi kullanır. Üçüncü taraf ters proxy kullanmanız ya da her bilgisayarda tekrar oturum açmanız gerekmez."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Bilgisayarlar arası ajan sanallaştırması da desteklenir: "
              },
              {
                "kind": "text",
                "value": "Bir bilgisayardaki orijinal ajan başka bir bilgisayarda doğrudan çalışır; alışkın olduğunuz araçları, Skill’leri ve proje kurallarını korur, SSH kurmanıza veya ortamı yeniden hazırlamanıza gerek kalmaz."
              }
            ]
          ]
        }
      ]
    },
    "q1": {
      "question": "dokod’da ajanlar neden diğer ürünlere göre bilgisayarlar arasında daha iyi çalışır?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Çünkü alttaki yaklaşım farklıdır. Diğer ürünler genellikle şu iki yoldan birini kullanır:"
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "1. Uzak masaüstü erişimi:"
            },
            {
              "kind": "text",
              "value": " Ajan hâlâ tek bir bilgisayara bağlıdır. Ortam değiştirmek masaüstleri arasında gidip gelmek demektir ve üretilen dosyalar uzak bilgisayarda kalır."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "strong",
              "value": "2. Komut yönlendirme:"
            },
            {
              "kind": "text",
              "value": " SSH / CLI / MCP / RPC sarmalayıcılarıyla komutlar hedef bilgisayarda çalışır ancak yerel "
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
              "value": ", proje bağlamı, "
            },
            {
              "kind": "code",
              "value": "CLAUDE.md"
            },
            {
              "kind": "text",
              "value": ", Skills, Hooks ve yerel oturum durumu ilk bilgisayarda kalır. Bu da yerel araçları bozabilir, proje kurallarını atlayabilir ve iş kalitesini düşürebilir."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod, işletim sistemi çekirdeği düzeyinde sanallaştırma kullanarak ajanın doğrudan hedef bilgisayardaki projenin içine girip çalışmasını sağlar."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Doğrudan projenin içinde:"
              },
              {
                "kind": "text",
                "value": " dokod ajan, bilgisayar ve araçları alt katmanda ayırır; hedef makineyi (bulut Linux, iç sunucu veya kendi bilgisayarınız) Mount Namespace ve kontrollü bağlamalarla ajan çalışma ortamına bağlayarak yerinde okuma, düzenleme ve çalıştırma imkânı verir."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Aynı yerel ajan:"
              },
              {
                "kind": "text",
                "value": " Hiçbir değişiklik gerekmez. Örneğin Claude Code dosyaları okumak ve düzenlemek için yerleşik araçlarını kullanır; proje bağlamı, "
              },
              {
                "kind": "code",
                "value": "CLAUDE.md"
              },
              {
                "kind": "text",
                "value": " ve Skills her zamanki gibi çalışır."
              }
            ]
          ]
        }
      ]
    },
    "q3": {
      "question": "Hesabım ve kodum nereye gidiyor?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Kodunuz bulunduğu bilgisayarda kalır. Önce tüm depoyu taşımanız veya genel IP’niz olması gerekmez. Claude Code ve Codex gibi aboneliklerde resmî sayfada kendi hesabınızla oturum açarsınız ve kimlik bilgileriniz oturum açtığınız bilgisayara kaydedilir. Ajan çalışırken gereken bağlam şifreli olarak aktarılır ve kullandığınız modelin sağlayıcısına gönderilir. Konuşmalarınız dokod’da saklanır."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Yalnızca giden şifreli tünel, doğrudan makinenizde yürütme:"
              },
              {
                "kind": "text",
                "value": " Kendi bilgisayarınız, şirket içi geliştirme makineniz veya GPU sunucunuz yalnızca giden şifreli bağlantı kurar — genel SSH, gelen port veya güvenlik duvarı değişikliği gerekmez. Tüm reponuzu önceden buluta taşımanıza gerek yoktur; ajanlar mevcut makinenizde doğrudan okur, düzenler ve çalıştırır, gerekli bağlam ve oturum kayıtları şifreli tünel üzerinden ihtiyaç duyuldukça aktarılır."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Resmî sayfada kendi hesabınızla oturum açın:"
              },
              {
                "kind": "text",
                "value": " Yerel ajanlar, o bilgisayarda oturum açtığınız Claude Code / Codex aboneliğini doğrudan kullanabilir. Yerel bilgisayarınızdaki ajanı sanallaştırıp bulutta veya başka bir yerel bilgisayarda kullanabilirsiniz; deneyim yerel kurulumla birebir aynı kalır."
              }
            ]
          ]
        }
      ]
    },
    "q8": {
      "question": "Birden çok bilgisayarda tek oturum kullanmak hesabım açısından doğru bir kullanım mı?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Hem bulut bilgisayarlarında hem de yerel bilgisayarlarda çalışan ajanlar sanallaştırmayı destekler. Bilgisayarlarınızdan birinde, resmî sayfada kendi hesabınızla bir kez oturum açmanız yeterlidir; böylece her birinde ayrı ayrı oturum açmadan aynı ajanla birden fazla bilgisayarınızı yönetebilirsiniz."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Sabit bir ağ çıkışı kullanıldığında hedef bilgisayarı değiştirmek ajanın çıkış IP adresini değiştirmez. Bu, farklı konumlardan erişim veya sık IP değişikliklerinden kaynaklanan güvenlik doğrulamalarını azaltabilir. Lütfen her yapay zekâ sağlayıcısının abonelik koşullarına uyun ve hesabınızı yalnızca kişisel kullanım için kullanın."
            }
          ]
        }
      ]
    },
    "q9": {
      "question": "Aynı anda çalışan görevler kodumu karıştırır mı?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bir Git projesinde her görevin kendi dalı ve çalışma ağacı vardır, değişiklikler ayrı kalır. İki görev aynı satırları değiştirirse birleştirirken çakışma çözmeniz gerekebilir. Yarıda model değiştirirseniz iş mevcut konuşma ve koddan sürer."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Çalışma ağacı yalıtımı ve dosya düzeyinde çakışma yönetimi: "
              },
              {
                "kind": "text",
                "value": "Varsayılan olarak her görevin kendi dalı ve çalışma ağacı dizini vardır, böylece değişiklikler ayrı kalır. Çalışma ağacını paylaşmaları gerekirse dokod’un yerleşik dosya düzeyinde çakışma çözümü sayesinde görevler düzenlemeleri dosyalara göre bölebilir, aynı dosyadaki değişiklikleri de devam etmeden önce koordine edebilir. Böylece güvenli biçimde paralel çalışabilirler."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Modeller arasında görev devri: "
              },
              {
                "kind": "text",
                "value": "Görev oturumu konuşma geçmişini, çalışma alanı ise kod değişikliklerini saklar. Başka bir modelle devam edebilir veya başka bir sağlayıcının modelinden aynı çalışmayı incelemesini isteyebilirsiniz."
              }
            ]
          ]
        }
      ]
    },
    "q10": {
      "question": "Her şeyi tek sohbette istersem yapay zekânın dikkati dağılır mı?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "dokod görevleri ana konuşmadan koordine eder ve ayrı ayrı yürütür. Böylece farklı isteklerin ayrıntıları kendi bağlamlarında kalır."
            }
          ]
        },
        {
          "kind": "list",
          "items": [
            [
              {
                "kind": "strong",
                "value": "Ana konuşma görevleri koordine eder ve sonuçları değerlendirmeye yarar: "
              },
              {
                "kind": "text",
                "value": "Hedefleriniz, önemli kararlar ve nihai sonuçlar burada kalır. Kaynak kodun ayrıntıları, denemeler ve derleme günlükleri ilgili görevde saklanır."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Her görevin kendi bağlamı vardır: "
              },
              {
                "kind": "text",
                "value": "Kod inceleme, dosya düzenleme ve testler arka plandaki ayrı görev oturumlarında yapılır. Ana konuşmaya yalnızca özet sonuçlar döner."
              }
            ],
            [
              {
                "kind": "strong",
                "value": "Paralel görevler birbirinden bağımsız kalır: "
              },
              {
                "kind": "text",
                "value": "Birden çok istek kendi bağlamında aynı anda ilerleyebilir. Ana konuşma sade kalır, böylece soru sormaya ve sonuçları değerlendirmeye devam edebilirsiniz."
              }
            ]
          ]
        }
      ]
    },
    "q12": {
      "question": "Claude Code veya Codex aboneliğim var, modellere yine ödeme yapacak mıyım? dokod neyi ücretlendiriyor?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Hayır. Mevcut aboneliğinizle oturum açın, model kullanımı aboneliğinizden düşer. dokod modeller için ayrıca ücret almaz. Yerel bilgisayar bağlamak ve yerel ajan kullanmak da ücretsizdir."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bulut bilgisayarlar ve bulut ajanları sandbox kullanım süresine göre ücretlendirilir. Yalnızca görevlerin fiilen çalıştığı süre için ücret alınır."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "15 ABD dolarlık üyelik genellikle tek bir bulut bilgisayarında günlük çalışma için yeterlidir."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bulut tarayıcısında otomatik testler için oluşan sandbox kullanım süresi üyelik haklarına dahildir; ayrıca sandbox süre ücreti alınmaz."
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
              "value": "Hayır. Mevcut aboneliğinizle oturum açın, model kullanımı aboneliğinizden düşer. dokod modeller için ayrıca ücret almaz. Yerel bilgisayar bağlamak ve yerel ajan kullanmak da ücretsizdir."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Bulut bilgisayarlar makine dakikasıyla ücretlendirilir. Yalnızca bilgisayarı gerçekten kullandığınız süre sayılır; buna görevleriniz üzerinde çalışan Agent’lar da dahildir. Görevden sonra bilgisayarın açık kaldığı kısa süre de sayılır. Platformun kendi işi için bilgisayarı uyandırdığı süre ücretsizdir. Daha büyük bilgisayarlar, belleklerine orantılı olarak daha fazla dakika sayar."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Her hesap tek seferlik ücretsiz makine dakikası hakkı alır. Aylık veya yıllık Lite, Plus ve Ultra planları buna ek olarak aylık bir hak ekler."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Ücretli bir planda hakkı aşan süre kredilerinizden düşülür; krediniz biterse bulut bilgisayar mevcut oturumun sonunda durur ve asla borç oluşmaz. Ücretsiz makine dakikaları hiçbir zaman kredilerle tamamlanmaz: bittiğinde bulut bilgisayar mevcut oturumun sonunda durur ve planınızı yükselterek devam edebilirsiniz."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Otomatik testler dahil bulut tarayıcı oturumları makine dakikasına sayılmaz."
            }
          ]
        },
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Güncel fiyatlar için dokod.ai fiyatlandırma sayfasına bakın."
            }
          ]
        }
      ]
    },
    "q7": {
      "question": "dokod açık kaynak mı? Kendi altyapımızda barındırabilir veya yerel Claude Code / Codex ile birlikte kullanabilir miyiz?",
      "blocks": [
        {
          "kind": "paragraph",
          "segments": [
            {
              "kind": "text",
              "value": "Kısmen. Web uygulaması, Mac uygulaması, istemci SDK’sı ve asistan istemleri MIT lisansıyla açık kaynak olarak yayımlandı. Arka uç dokod tarafından barındırılıyor ve kaynak kodu henüz açık değil. Bu yüzden yalnızca herkese açık depoyu kullanarak dokod’u kendi altyapınızda barındıramazsınız. Yine de bilgisayarınızdaki Claude Code veya Codex’i doğrudan bağlayarak bulutta test ve önizleme yapabilirsiniz."
            }
          ]
        }
      ]
    }
  }
};
