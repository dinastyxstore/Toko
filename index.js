const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const readline = require('readline');
const fs = require('fs');
const axios = require('axios');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = (text) => new Promise((resolve) => rl.question(text, resolve));

// --- 1. KONFIGURASI ---
const ownerNumber = '153382207676664@lid'; 
const GROQ_API_KEY = 'YOUR API'; // groq API
const dbPath = './database.json';
const baseUrl = "https://jagoanitem.com/";

// --- 2. FUNGSI DATABASE ---
function loadDB() {
    if (!fs.existsSync(dbPath)) {
        const initialData = {
            ytprem: { nama: 'YOUTUBE PREMIUM', harga: '15.000', stok: 0, slug: 'order/youtube-premium' }
        };
        fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2));
        return initialData;
    }
    return JSON.parse(fs.readFileSync(dbPath));
}

function saveDB(data) {
    fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
}

let db_produk = loadDB();

// --- 3. FUNGSI GROQ AI ---
async function chatAI(text) {
    if (!text || text.length < 2) return "Iya kak? Ada yang bisa dibantu?";
    
    let infoStok = "";
    for (let key in db_produk) {
        const p = db_produk[key];
        infoStok += `- ${p.nama}: Rp ${p.harga}, Stok ${p.stok}. Link: ${baseUrl}${p.slug}\n`;
    }

    try {
        const res = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
            model: "llama-3.3-70b-versatile", 
            messages: [
                {
                    role: "system",
                    content: `Kamu asisten JagoanItem milik Galih. Jawab gaul ala Gen Z & informatif. 
                    DATA STOK:
                    ${infoStok}
                    ATURAN: Sebutkan harga & link order jika stok > 0. Jika stok 0 katakan habis.`
                },
                { role: "user", content: text }
            ],
            temperature: 0.7
        }, {
            headers: {
                'Authorization': `Bearer ${GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });
        return res.data.choices[0].message.content;
    } catch (e) {
        return "Duh, otak AI lagi loading nih. Coba tanya lagi ya!";
    }
}

// --- 4. ENGINE WHATSAPP ---
async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('sesi_bot');
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        browser: ["Ubuntu", "Chrome", "20.0.04"],
    });

    if (!sock.authState.creds.registered) {
        console.clear();
        console.log("=== JAGOAN STORE V6 (STABLE) ===");
        const phoneNumber = await question('Masukkan Nomor WA Bot (628xxx): ');
        await new Promise(resolve => setTimeout(resolve, 3000));
        const code = await sock.requestPairingCode(phoneNumber.trim());
        console.log(`\n✅ KODE PAIRING ANDA: ${code}\n`);
    }

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async ({ messages }) => {
        try {
            const msg = messages[0];
            if (!msg.message || msg.key.fromMe) return;

            const jid = msg.key.remoteJid;
            const type = Object.keys(msg.message)[0];
            const body = (type === 'conversation') ? msg.message.conversation : 
                         (type === 'extendedTextMessage') ? msg.message.extendedTextMessage.text : '';

            const prefix = '.';
            const isCommand = body.startsWith(prefix);
            const command = isCommand ? body.slice(1).trim().split(/ +/).shift().toLowerCase() : '';
            const args = body.trim().split(/ +/).slice(1);
            const isOwner = jid === ownerNumber;

            if (isCommand) {
                switch (command) {
                    case 'menu':
                        let menu = `🛒 *JAGOAN ITEM MENU* 👋\n\n`;
                        for (let key in db_produk) menu += `• *.${key}* - ${db_produk[key].nama}\n`;
                        if (isOwner) {
                            menu += `\n🛠️ *OWNER ONLY:*\n`;
                            menu += `• .addprod [cmd]|[nama]|[harga]|[slug]\n`;
                            menu += `• .delprod [cmd]\n`;
                            menu += `• .stok [cmd] [qty]\n`;
                        }
                        await sock.sendMessage(jid, { text: menu });
                        break;
                    
                    case 'stok': // Langsung set stok (contoh: .stok ytprem 50)
                        if (!isOwner) return;
                        if (db_produk[args[0]]) {
                            db_produk[args[0]].stok = parseInt(args[1]);
                            saveDB(db_produk);
                            await sock.sendMessage(jid, { text: `✅ Stok ${args[0]} berhasil diset ke ${args[1]}!` });
                        }
                        break;

                    case 'addprod': // Contoh: .addprod ml|Mobile Legends|15.000|topup-ml
                        if (!isOwner) return;
                        const dataAdd = args.join(' ').split('|');
                        if (dataAdd.length < 4) return sock.sendMessage(jid, { text: "Format: .addprod cmd|Nama|Harga|Slug" });
                        
                        db_produk[dataAdd[0].trim()] = {
                            nama: dataAdd[1].trim(),
                            harga: dataAdd[2].trim(),
                            stok: 0,
                            slug: dataAdd[3].trim()
                        };
                        saveDB(db_produk);
                        await sock.sendMessage(jid, { text: `✅ Produk *${dataAdd[1]}* berhasil ditambah!` });
                        break;

                    case 'delprod': // Contoh: .delprod ml
                        if (!isOwner) return;
                        const target = args[0];
                        if (db_produk[target]) {
                            delete db_produk[target];
                            saveDB(db_produk);
                            await sock.sendMessage(jid, { text: `🗑️ Produk ${target} berhasil dihapus!` });
                        }
                        break;

                    default:
                        // Cek apakah command adalah key produk (contoh user ketik .ytprem)
                        if (db_produk[command]) {
                            const p = db_produk[command];
                            const teksProd = `📦 *${p.nama}*\n💰 Harga: Rp ${p.harga}\n📊 Stok: ${p.stok}\n🛒 Link: ${baseUrl}${p.slug}`;
                            await sock.sendMessage(jid, { text: teksProd });
                        } else {
                            const resp = await chatAI(body.slice(1));
                            await sock.sendMessage(jid, { text: resp });
                        }
                        break;
                }
            } else if (!jid.endsWith('@g.us')) {
                const resp = await chatAI(body);
                await sock.sendMessage(jid, { text: resp });
            }
        } catch (e) { console.log("Error:", e); }
    });

    sock.ev.on('connection.update', (u) => {
        const { connection, lastDisconnect } = u;
        if (connection === 'close') {
            const shouldReconnect = lastDisconnect.error?.output?.statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) startBot();
        } else if (connection === 'open') {
            console.log('✅ JAGOAN STORE V6 ONLINE!');
        }
    });
}

startBot();
      
