function sendRpc(method, params) {
  return new Promise((resolve, reject) => {
    const provider = web3.currentProvider;
    const payload = {
      jsonrpc: "2.0",
      method,
      params,
      id: Date.now() + Math.floor(Math.random() * 100000)
    };
    const fn = provider.sendAsync || provider.send;
    fn.call(provider, payload, (err, res) => {
      if (err) return reject(err);
      if (res && res.error) return reject(new Error(res.error.message || JSON.stringify(res.error)));
      resolve(res);
    });
  });
}

async function increase(duration) {
  await sendRpc("evm_increaseTime", [duration]);
  await sendRpc("evm_mine", []);
}

const duration = {
  seconds: function (val) {
    return val;
  },
  minutes: function (val) {
    return val * this.seconds(60);
  },
  hours: function (val) {
    return val * this.minutes(60);
  },
  days: function (val) {
    return val * this.hours(24);
  }
};

module.exports = {
  increase,
  duration
};
