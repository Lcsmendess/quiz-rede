const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

// 1. Servidor HTTP simples para entregar o index.html aos navegadores
const server = http.createServer((req, res) => {
    const filePath = path.join(__dirname, 'public', 'index.html');
    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(500);
            res.end('Erro ao carregar a interface.');
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
    });
});

const wss = new WebSocket.Server({ server });

// Banco de perguntas
const perguntas = [
    { q: "Qual protocolo garante entrega ordenada e confiável de pacotes?", opcoes: ["UDP", "TCP", "ICMP", "ARP"], correta: 1 },
    { q: "Qual porta padrão o protocolo HTTP utiliza?", opcoes: ["21", "22", "80", "443"], correta: 2 },
    { q: "Em sistemas distribuídos, o que significa 'concorrência'?", opcoes: ["Execução simultânea de tarefas", "Falha de hardware", "Criptografia de rede", "Backup em nuvem"], correta: 0 }
];

// 2. Estado Compartilhado do Jogo
let estado = {
    jogadores: [], // { id, nome, pontos, ws }
    perguntaAtual: 0,
    rodadaAberta: false,
    jogoIniciado: false
};

let timerRodada = null;

// Função auxiliar para enviar dados a todos os clientes (Broadcast)
function broadcast(dados) {
    const msg = JSON.stringify(dados);
    estado.jogadores.forEach(j => {
        if (j.ws.readyState === WebSocket.OPEN) {
            j.ws.send(msg);
        }
    });
}

// Avança para a próxima pergunta ou encerra
function proximaRodada() {
    clearTimeout(timerRodada);

    if (estado.perguntaAtual >= perguntas.length) {
        estado.jogoIniciado = false;
        estado.rodadaAberta = false;
        broadcast({
            tipo: 'FIM_JOGO',
            placar: estado.jogadores.map(j => ({ nome: j.nome, pontos: j.pontos }))
        });
        return;
    }

    estado.rodadaAberta = true;
    const p = perguntas[estado.perguntaAtual];

    broadcast({
        tipo: 'NOVA_PERGUNTA',
        numero: estado.perguntaAtual + 1,
        total: perguntas.length,
        pergunta: p.q,
        opcoes: p.opcoes,
        placar: estado.jogadores.map(j => ({ nome: j.nome, pontos: j.pontos }))
    });

    // Timeout de 15 segundos caso ninguém responda (Falha de resposta)
    timerRodada = setTimeout(() => {
        if (estado.rodadaAberta) {
            estado.rodadaAberta = false;
            broadcast({ tipo: 'INFO', mensagem: 'Tempo esgotado! Ninguém pontuou.' });
            estado.perguntaAtual++;
            setTimeout(proximaRodada, 3000);
        }
    }, 15000);
}

// 3. Conexão dos Jogadores
wss.on('connection', (ws) => {
    if (estado.jogadores.length >= 2) {
        ws.send(JSON.stringify({ tipo: 'ERRO', mensagem: 'Sala cheia! Apenas 2 jogadores permitidos.' }));
        ws.close();
        return;
    }

    const idJogador = estado.jogadores.length + 1;
    const jogador = { id: idJogador, nome: `Jogador ${idJogador}`, pontos: 0, ws };
    estado.jogadores.push(jogador);

    ws.send(JSON.stringify({ tipo: 'BEM_VINDO', id: idJogador, nome: jogador.nome }));
    broadcast({ tipo: 'INFO', mensagem: `${jogador.nome} entrou na sala (${estado.jogadores.length}/2).` });

    // Inicia automaticamente quando 2 jogadores conectarem
    if (estado.jogadores.length === 2 && !estado.jogoIniciado) {
        estado.jogoIniciado = true;
        estado.perguntaAtual = 0;
        broadcast({ tipo: 'INFO', mensagem: 'Todos conectados! O jogo vai começar em 3 segundos...' });
        setTimeout(proximaRodada, 3000);
    }

    // 4. Tratamento de Mensagens e Concorrência
    ws.on('message', (mensagem) => {
        const dados = JSON.parse(mensagem);

        if (dados.tipo === 'RESPOSTA') {
            // Como o Node.js é single-threaded no Event Loop, a verificação e alteração
            // imediata de 'rodadaAberta' garante exclusão mútua contra cliques simultâneos.
            if (!estado.rodadaAberta) {
                return; // Ignora respostas tardias ou simultâneas após o primeiro acerto
            }

            const perguntaObj = perguntas[estado.perguntaAtual];

            if (dados.indiceOpcao === perguntaObj.correta) {
                // Trava a rodada imediatamente para o segundo jogador não pontuar
                estado.rodadaAberta = false;
                clearTimeout(timerRodada);

                jogador.pontos += 10;
                broadcast({
                    tipo: 'ACERTO',
                    vencedorRodada: jogador.nome,
                    placar: estado.jogadores.map(j => ({ nome: j.nome, pontos: j.pontos }))
                });

                estado.perguntaAtual++;
                setTimeout(proximaRodada, 3000);
            } else {
                ws.send(JSON.stringify({ tipo: 'ERRO_RESPOSTA', mensagem: 'Resposta incorreta! Aguarde o oponente ou a próxima rodada.' }));
            }
        }
    });

    // 5. Tratamento de Falha de Comunicação (Desconexão)
    ws.on('close', () => {
        const index = estado.jogadores.indexOf(jogador);
        if (index !== -1) {
            estado.jogadores.splice(index, 1);
        }

        clearTimeout(timerRodada);
        estado.jogoIniciado = false;
        estado.rodadaAberta = false;

        if (estado.jogadores.length > 0) {
            broadcast({
                tipo: 'DESCONEXAO',
                mensagem: `${jogador.nome} perdeu a conexão! Partida encerrada por W.O.`
            });
        }
        // Reseta pontos para uma nova partida
        estado.jogadores.forEach(j => j.pontos = 0);
    });
});

const PORTA = 3000;
server.listen(PORTA, '0.0.0.0', () => {
    console.log(`Servidor rodando! Acesse http://localhost:${PORTA}`);
});
