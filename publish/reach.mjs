// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] Asks a game server what it's called and playing, the way a server browser does.
import dgram from 'node:dgram';

// [rc4l] 0xff for "not packed", then LAUNCHER_SERVER_CHALLENGE, SQF_NAME | SQF_MAPNAME, and a time to send back (networkshared.h and sv_main.h in ForkUnderA).
const QUERY = Buffer.from([0xff, 199, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0]);

// [rc4l] What the server at "ip:port" answers, or null when nothing comes back. It's asked more than once, since a packet can get lost.
export function askServer(at, { tries = 5, wait = 1000 } = {}) {
  const [ip, port] = at.split(':'), socket = dgram.createSocket('udp4');
  return new Promise((resolve) => {
    let timer;
    const end = (answer) => { clearTimeout(timer); socket.close(); resolve(answer); };
    const send = () => {
      if (!tries--) return end(null);
      // [rc4l] One that can't be sent counts as lost.
      socket.send(QUERY, Number(port), ip, () => {});
      timer = setTimeout(send, wait);
      return undefined;
    };
    socket.on('message', (answer) => end(answer));
    send();
  });
}
